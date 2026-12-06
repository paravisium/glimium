//! Relais d'appel entre amis (TURN pair-à-pair).
//!
//! L'appli bureau peut servir de relais pour les appels de ses contacts (et pour son propre
//! téléphone) quand deux appareils ne peuvent pas se joindre en direct (4G, CGNAT).
//! Pas de serveur central : le relais, c'est un ami.
//!
//! - Serveur TURN intégré (crate `turn`, RFC 5766), identifiants temporaires HMAC (« REST TURN ») :
//!   le secret reste sur ce PC, les contacts reçoivent des identifiants qui expirent.
//! - Le son et l'image restent chiffrés de bout en bout (DTLS-SRTP) : le relais ne peut pas écouter.
//! - Protection du réseau local : le relais refuse d'envoyer vers (ou de recevoir depuis) une
//!   adresse privée, de bouclage ou locale. Personne ne peut s'en servir pour entrer chez toi.
//! - Ouverture automatique des ports sur la box (UPnP), renouvelée toutes les 20 min.
//! - Limite d'allocations simultanées (un appel relayé = 1 ou 2 allocations).

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use tokio::net::UdpSocket;
use turn::auth::{generate_auth_key, AuthHandler};
use turn::relay::RelayAddressGenerator;
use turn::server::config::{ConnConfig, ServerConfig};
use turn::server::Server;
use webrtc_util::Conn;

pub const DEFAULT_PORT: u16 = 3478;
/// Ports relayés : PORT+1 … PORT+RELAY_PORTS.
pub const RELAY_PORTS: u16 = 16;
pub const MAX_ALLOCATIONS: usize = 8;
/// Validité des identifiants donnés aux contacts (réduite de 8 à 3 jours, audit M5).
pub const CRED_DAYS: u64 = 3;
/// Plafond de débit sortant par allocation (4 Mio/s, anti-abus bande passante domicile).
const MAX_BYTES_PER_SEC: usize = 4 * 1024 * 1024;
const REALM: &str = "glimium";

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct RelayConfig {
    pub enabled: bool,
    #[serde(default)]
    pub port: u16,
    /// Secret HMAC (aléatoire, ne quitte jamais ce PC).
    #[serde(default)]
    pub secret: String,
}

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RelayStatus {
    pub enabled: bool,
    /// off | starting | ready | unreachable | error
    pub state: String,
    pub port: u16,
    pub public_ip: Option<String>,
    /// Ports ouverts automatiquement sur la box.
    pub upnp: bool,
    pub error: Option<String>,
    pub active: usize,
    /// Identifiants à partager avec les contacts (prêts pour RTCPeerConnection).
    pub urls: Vec<String>,
    pub username: Option<String>,
    pub credential: Option<String>,
    pub until: Option<u64>,
}

pub type Shared = Arc<Mutex<RelayStatus>>;

fn path(dir: &Path) -> PathBuf {
    dir.join("relay.json")
}

pub fn load(dir: &Path) -> RelayConfig {
    let mut c: RelayConfig = std::fs::read(path(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    if c.port == 0 {
        c.port = DEFAULT_PORT;
    }
    c
}

pub fn save(dir: &Path, c: &RelayConfig) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join("relay.json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(c)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(tmp, path(dir))
}

pub fn new_secret() -> String {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).expect("aléa système");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Identifiants « REST TURN » : nom = `<expiration>` ou `<expiration>:<contact>`, mot de passe = HMAC-SHA1(secret, nom).
fn sign_turn_username(secret: &str, username: &str) -> String {
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, secret.as_bytes());
    let tag = ring::hmac::sign(&key, username.as_bytes());
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(tag.as_ref())
}

pub fn credentials(secret: &str, now: u64) -> (String, String, u64) {
    let until = now + CRED_DAYS * 86400;
    let username = until.to_string();
    let pass = sign_turn_username(secret, &username);
    (username, pass, until)
}

/// Identifiants distincts par contact (`<expiration>:<préfixe-pubkey>`, audit M5).
pub fn credentials_for(secret: &str, peer: &str, now: u64) -> (String, String, u64) {
    let until = now + CRED_DAYS * 86400;
    let tag: String = peer
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .take(16)
        .map(|c| c.to_ascii_lowercase())
        .collect();
    let username = if tag.is_empty() {
        until.to_string()
    } else {
        format!("{until}:{tag}")
    };
    let pass = sign_turn_username(secret, &username);
    (username, pass, until)
}

/// Authentification TURN acceptant `<expiration>` et `<expiration>:<contact>`.
struct PeerAuthHandler {
    shared_secret: String,
}

impl AuthHandler for PeerAuthHandler {
    fn auth_handle(&self, username: &str, realm: &str, _src_addr: SocketAddr) -> Result<Vec<u8>, turn::Error> {
        let exp_part = username.split(':').next().unwrap_or("");
        let exp: u64 = exp_part
            .parse()
            .map_err(|_| turn::Error::Other("identifiant TURN invalide".into()))?;
        if exp < now() {
            return Err(turn::Error::Other("identifiant TURN expiré".into()));
        }
        let password = sign_turn_username(&self.shared_secret, username);
        Ok(generate_auth_key(username, realm, &password))
    }
}

/// Adresse joignable depuis Internet ? (sinon : réseau local, bouclage, CGNAT, etc.)
pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let o = v.octets();
            !(v.is_private()
                || v.is_loopback()
                || v.is_link_local()
                || v.is_unspecified()
                || v.is_broadcast()
                || v.is_multicast()
                || v.is_documentation()
                || o[0] == 0
                || (o[0] == 100 && (o[1] & 0xc0) == 64) // 100.64/10 (CGNAT)
                || (o[0] == 192 && o[1] == 0 && o[2] == 0)
                || o[0] >= 240)
        }
        IpAddr::V6(v) => {
            if let Some(m) = v.to_ipv4_mapped() {
                return is_public(IpAddr::V4(m));
            }
            let s = v.segments();
            !(v.is_loopback()
                || v.is_unspecified()
                || v.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00 // ULA
                || (s[0] & 0xffc0) == 0xfe80) // lien local
        }
    }
}

/// Socket relayé filtré : jamais d'échange avec une adresse non publique + plafond de débit.
struct GuardedConn {
    inner: Arc<UdpSocket>,
    allow_private: bool,
    count: Arc<AtomicUsize>,
    closed: std::sync::atomic::AtomicBool,
    rate: Mutex<(std::time::Instant, usize)>,
}

impl GuardedConn {
    fn ok(&self, a: &SocketAddr) -> bool {
        self.allow_private || is_public(a.ip())
    }
    fn within_rate(&self, bytes: usize) -> bool {
        let mut g = self.rate.lock().unwrap();
        if g.0.elapsed() >= Duration::from_secs(1) {
            *g = (std::time::Instant::now(), 0);
        }
        if g.1.saturating_add(bytes) > MAX_BYTES_PER_SEC {
            return false;
        }
        g.1 += bytes;
        true
    }
}

#[async_trait]
impl Conn for GuardedConn {
    async fn connect(&self, addr: SocketAddr) -> webrtc_util::Result<()> {
        if !self.ok(&addr) {
            return Err(webrtc_util::Error::Other("adresse refusée".into()));
        }
        self.inner.connect(addr).await?;
        Ok(())
    }
    async fn recv(&self, buf: &mut [u8]) -> webrtc_util::Result<usize> {
        Ok(self.recv_from(buf).await?.0)
    }
    async fn recv_from(&self, buf: &mut [u8]) -> webrtc_util::Result<(usize, SocketAddr)> {
        loop {
            let (n, a) = self.inner.recv_from(buf).await?;
            if self.ok(&a) {
                return Ok((n, a));
            }
        }
    }
    async fn send(&self, buf: &[u8]) -> webrtc_util::Result<usize> {
        Ok(self.inner.send(buf).await?)
    }
    async fn send_to(&self, buf: &[u8], target: SocketAddr) -> webrtc_util::Result<usize> {
        if !self.ok(&target) || !self.within_rate(buf.len()) {
            return Ok(buf.len()); // avalé en silence
        }
        Ok(self.inner.send_to(buf, target).await?)
    }
    fn local_addr(&self) -> webrtc_util::Result<SocketAddr> {
        Ok(self.inner.local_addr()?)
    }
    fn remote_addr(&self) -> Option<SocketAddr> {
        None
    }
    async fn close(&self) -> webrtc_util::Result<()> {
        if !self.closed.swap(true, Ordering::SeqCst) {
            self.count.fetch_sub(1, Ordering::SeqCst);
        }
        Ok(())
    }
    fn as_any(&self) -> &(dyn std::any::Any + Send + Sync) {
        self
    }
}

impl Drop for GuardedConn {
    fn drop(&mut self) {
        if !self.closed.swap(true, Ordering::SeqCst) {
            self.count.fetch_sub(1, Ordering::SeqCst);
        }
    }
}

struct GuardedRelays {
    public_ip: IpAddr,
    bind_ip: IpAddr,
    min: u16,
    max: u16,
    allow_private: bool,
    count: Arc<AtomicUsize>,
}

#[async_trait]
impl RelayAddressGenerator for GuardedRelays {
    fn validate(&self) -> Result<(), turn::Error> {
        Ok(())
    }
    async fn allocate_conn(&self, use_ipv4: bool, _requested_port: u16) -> Result<(Arc<dyn Conn + Send + Sync>, SocketAddr), turn::Error> {
        if !use_ipv4 {
            return Err(turn::Error::Other("IPv6 non relayé".into()));
        }
        if self.count.load(Ordering::SeqCst) >= MAX_ALLOCATIONS {
            return Err(turn::Error::Other("relais complet".into()));
        }
        for port in self.min..=self.max {
            if let Ok(sock) = UdpSocket::bind(SocketAddr::new(self.bind_ip, port)).await {
                self.count.fetch_add(1, Ordering::SeqCst);
                let conn = GuardedConn {
                    inner: Arc::new(sock),
                    allow_private: self.allow_private,
                    count: self.count.clone(),
                    closed: false.into(),
                    rate: Mutex::new((std::time::Instant::now(), 0)),
                };
                return Ok((Arc::new(conn), SocketAddr::new(self.public_ip, port)));
            }
        }
        Err(turn::Error::Other("plus de port libre".into()))
    }
}

pub struct Running {
    server: Server,
    pub count: Arc<AtomicUsize>,
}

impl Running {
    pub async fn close(&self) {
        let _ = self.server.close().await;
    }
}

/// Démarre le serveur TURN. `public_ip` = adresse annoncée aux correspondants.
pub async fn serve(bind_ip: IpAddr, port: u16, public_ip: IpAddr, secret: &str, allow_private: bool) -> Result<Running, String> {
    let sock = UdpSocket::bind(SocketAddr::new(bind_ip, port)).await.map_err(|e| format!("port {port} occupé : {e}"))?;
    let count = Arc::new(AtomicUsize::new(0));
    let server = Server::new(ServerConfig {
        conn_configs: vec![ConnConfig {
            conn: Arc::new(sock),
            relay_addr_generator: Box::new(GuardedRelays {
                public_ip,
                bind_ip,
                min: port + 1,
                max: port + RELAY_PORTS,
                allow_private,
                count: count.clone(),
            }),
        }],
        realm: REALM.into(),
        auth_handler: Arc::new(PeerAuthHandler { shared_secret: secret.to_string() }),
        channel_bind_timeout: Duration::from_secs(0),
        alloc_close_notify: None,
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(Running { server, count })
}

/// Adresse locale utilisée pour sortir vers `to` (pour dire à la box où renvoyer les paquets).
fn local_ip_towards(to: SocketAddr) -> Option<IpAddr> {
    let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect(to).ok()?;
    s.local_addr().ok().map(|a| a.ip())
}

/// Ouvre les ports sur la box (UPnP). Renvoie l'adresse publique de la box.
async fn upnp_open(port: u16) -> Result<IpAddr, String> {
    use igd_next::aio::tokio::search_gateway;
    use igd_next::{PortMappingProtocol, SearchOptions};
    let gw = search_gateway({ let mut o = SearchOptions::default(); o.timeout = Some(Duration::from_secs(4)); o }).await.map_err(|e| format!("box sans UPnP : {e}"))?;
    let lan = local_ip_towards(gw.addr).ok_or("adresse locale introuvable")?;
    let ext = gw.get_external_ip().await.map_err(|e| e.to_string())?;
    for p in port..=port + RELAY_PORTS {
        gw.add_port(PortMappingProtocol::UDP, p, SocketAddr::new(lan, p), 3600, "Glimium relais d'appel").await.map_err(|e| format!("la box refuse d'ouvrir le port {p} : {e}"))?;
    }
    Ok(ext)
}

async fn upnp_close(port: u16) {
    use igd_next::aio::tokio::search_gateway;
    use igd_next::{PortMappingProtocol, SearchOptions};
    if let Ok(gw) = search_gateway({ let mut o = SearchOptions::default(); o.timeout = Some(Duration::from_secs(3)); o }).await {
        for p in port..=port + RELAY_PORTS {
            let _ = gw.remove_port(PortMappingProtocol::UDP, p).await;
        }
    }
}

/// Adresse publique vue de l'extérieur (requête STUN « Binding »).
pub async fn stun_public_ip(server: &str) -> Result<IpAddr, String> {
    let s = UdpSocket::bind("0.0.0.0:0").await.map_err(|e| e.to_string())?;
    let mut req = [0u8; 20];
    req[0..2].copy_from_slice(&0x0001u16.to_be_bytes());
    req[4..8].copy_from_slice(&0x2112A442u32.to_be_bytes());
    getrandom::fill(&mut req[8..20]).map_err(|e| e.to_string())?;
    s.send_to(&req, server).await.map_err(|e| e.to_string())?;
    let mut buf = [0u8; 512];
    let (n, _) = tokio::time::timeout(Duration::from_secs(3), s.recv_from(&mut buf)).await.map_err(|_| "STUN muet".to_string())?.map_err(|e| e.to_string())?;
    parse_stun_ip(&buf[..n], &req[8..20]).ok_or_else(|| "réponse STUN illisible".into())
}

fn parse_stun_ip(b: &[u8], tid: &[u8]) -> Option<IpAddr> {
    if b.len() < 20 || b[0..2] != [0x01, 0x01] || &b[8..20] != tid {
        return None;
    }
    let mut i = 20;
    while i + 4 <= b.len() {
        let t = u16::from_be_bytes([b[i], b[i + 1]]);
        let l = u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize;
        let v = b.get(i + 4..i + 4 + l)?;
        if (t == 0x0020 || t == 0x0001) && l >= 8 && v[1] == 0x01 {
            let mut ip = [v[4], v[5], v[6], v[7]];
            if t == 0x0020 {
                for (k, x) in ip.iter_mut().enumerate() {
                    *x ^= 0x2112A442u32.to_be_bytes()[k];
                }
            }
            return Some(IpAddr::V4(Ipv4Addr::from(ip)));
        }
        i += 4 + ((l + 3) & !3);
    }
    None
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn fill_creds(st: &mut RelayStatus, secret: &str, ip: IpAddr, port: u16) {
    let (u, c, until) = credentials(secret, now());
    st.urls = vec![format!("turn:{ip}:{port}?transport=udp")];
    st.username = Some(u);
    st.credential = Some(c);
    st.until = Some(until);
}

/// Boucle de vie du relais (tâche de fond) : UPnP → adresse publique → serveur → renouvellements.
pub fn start(cfg: RelayConfig, status: Shared, stop: tokio::sync::watch::Receiver<bool>) {
    tauri::async_runtime::spawn(async move {
        let mut stop = stop;
        let port = cfg.port;
        {
            let mut s = status.lock().unwrap();
            *s = RelayStatus { enabled: true, state: "starting".into(), port, ..Default::default() };
        }
        // 1. Box : UPnP si possible, sinon adresse vue par STUN (ports à ouvrir à la main).
        let (ip, upnp, warn) = match upnp_open(port).await {
            Ok(ip) => (Some(ip), true, None),
            Err(e) => match stun_public_ip("stun.cloudflare.com:3478").await {
                Ok(ip) => (Some(ip), false, Some(e)),
                Err(e2) => (None, false, Some(format!("{e} ; {e2}"))),
            },
        };
        let Some(ip) = ip else {
            let mut s = status.lock().unwrap();
            s.state = "error".into();
            s.error = warn;
            return;
        };
        if !is_public(ip) {
            {
                let mut s = status.lock().unwrap();
                s.state = "unreachable".into();
                s.public_ip = Some(ip.to_string());
                s.error = Some("ta box n'a pas d'adresse publique (CGNAT de l'opérateur) : impossible de relayer d'ici".into());
            }
            if upnp {
                upnp_close(port).await;
            }
            return;
        }
        let running = match serve(IpAddr::V4(Ipv4Addr::UNSPECIFIED), port, ip, &cfg.secret, false).await {
            Ok(r) => r,
            Err(e) => {
                {
                    let mut s = status.lock().unwrap();
                    s.state = "error".into();
                    s.error = Some(e);
                }
                if upnp {
                    upnp_close(port).await;
                }
                return;
            }
        };
        {
            let mut s = status.lock().unwrap();
            s.state = "ready".into();
            s.public_ip = Some(ip.to_string());
            s.upnp = upnp;
            // Sans UPnP, ça ne marche que si les ports sont redirigés à la main : on le signale.
            s.error = if upnp { None } else { Some(format!("ouverture automatique impossible ({}) : redirige les ports UDP {}–{} vers ce PC dans ta box", warn.unwrap_or_default(), port, port + RELAY_PORTS)) };
            fill_creds(&mut s, &cfg.secret, ip, port);
        }
        // 2. Entretien : bail UPnP, identifiants, compteur.
        let mut tick = tokio::time::interval(Duration::from_secs(20 * 60));
        tick.tick().await;
        loop {
            tokio::select! {
                _ = tick.tick() => {
                    let mut ip_now = ip;
                    if upnp {
                        if let Ok(x) = upnp_open(port).await { ip_now = x; }
                    }
                    let mut s = status.lock().unwrap();
                    s.active = running.count.load(Ordering::SeqCst);
                    if ip_now != ip {
                        // Nouvelle adresse : on redémarre proprement au prochain lancement.
                        s.state = "error".into();
                        s.error = Some("l'adresse de la box a changé : relance Glimium".into());
                    } else if s.until.unwrap_or(0) < now() + 86400 {
                        fill_creds(&mut s, &cfg.secret, ip, port);
                    }
                }
                _ = stop.changed() => break,
            }
        }
        running.close().await;
        if upnp {
            upnp_close(port).await;
        }
        let mut s = status.lock().unwrap();
        *s = RelayStatus { state: "off".into(), port, ..Default::default() };
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adresses_publiques() {
        for p in ["8.8.8.8", "1.2.3.4", "2a01:e0a::1"] {
            assert!(is_public(p.parse().unwrap()), "{p}");
        }
        for p in ["192.168.1.1", "10.0.0.2", "172.20.1.1", "127.0.0.1", "100.72.0.1", "169.254.1.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:192.168.1.5", "255.255.255.255"] {
            assert!(!is_public(p.parse().unwrap()), "{p}");
        }
    }

    #[test]
    fn identifiants_rest_turn() {
        let (u, c, until) = credentials("secret", 1_000_000);
        assert_eq!(u, (1_000_000 + CRED_DAYS * 86400).to_string());
        assert_eq!(until, 1_000_000 + CRED_DAYS * 86400);
        let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, b"secret");
        use base64::Engine;
        assert_eq!(c, base64::engine::general_purpose::STANDARD.encode(ring::hmac::sign(&key, u.as_bytes()).as_ref()));
        let (up, cp, _) = credentials_for("secret", "AABBCCDD1122334455667788", 1_000_000);
        assert!(up.ends_with(":aabbccdd11223344"));
        assert_ne!(cp, c);
    }

    #[test]
    fn stun_xor() {
        let tid = [7u8; 12];
        let mut b = vec![0x01, 0x01, 0, 12, 0x21, 0x12, 0xA4, 0x42];
        b.extend_from_slice(&tid);
        let ip = [203u8, 0, 113, 9];
        let m = 0x2112A442u32.to_be_bytes();
        b.extend_from_slice(&[0x00, 0x20, 0, 8, 0, 1, 0, 0, ip[0] ^ m[0], ip[1] ^ m[1], ip[2] ^ m[2], ip[3] ^ m[3]]);
        assert_eq!(parse_stun_ip(&b, &tid), Some("203.0.113.9".parse().unwrap()));
    }

    #[tokio::test]
    async fn refuse_les_identifiants_faux_et_relaie_les_bons() {
        // Serveur réel sur 127.0.0.1, client TURN de la même crate.
        let secret = "s3cret";
        let srv = serve("127.0.0.1".parse().unwrap(), 34780, "127.0.0.1".parse().unwrap(), secret, true).await.unwrap();
        let (u, c, _) = credentials(secret, now());
        for (user, pass, ok) in [(u.clone(), c.clone(), true), (u.clone(), "faux".to_string(), false)] {
            let conn = Arc::new(UdpSocket::bind("127.0.0.1:0").await.unwrap());
            let client = turn::client::Client::new(turn::client::ClientConfig {
                stun_serv_addr: "127.0.0.1:34780".into(),
                turn_serv_addr: "127.0.0.1:34780".into(),
                username: user,
                password: pass,
                realm: REALM.into(),
                software: String::new(),
                rto_in_ms: 0,
                conn,
                vnet: None,
            })
            .await
            .unwrap();
            client.listen().await.unwrap();
            let r = tokio::time::timeout(Duration::from_secs(5), client.allocate()).await.unwrap();
            assert_eq!(r.is_ok(), ok);
            if let Ok(relay) = r {
                let a = relay.local_addr().unwrap();
                assert!(a.port() > 34780 && a.port() <= 34780 + RELAY_PORTS);
                assert_eq!(srv.count.load(Ordering::SeqCst), 1);
                let _ = relay.close().await;
            }
            let _ = client.close().await;
        }
        srv.close().await;
    }

    /// Pour les tests de bout en bout (navigateurs) : `GLIMIUM_RELAY_E2E=<secret> cargo test serve_e2e -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn serve_e2e() {
        let secret = std::env::var("GLIMIUM_RELAY_E2E").unwrap_or_else(|_| "e2e".into());
        let srv = serve("127.0.0.1".parse().unwrap(), 34790, "127.0.0.1".parse().unwrap(), &secret, true).await.unwrap();
        let (u, c, until) = credentials(&secret, now());
        println!("CREDS {u} {c} {until}");
        for _ in 0..600 {
            tokio::time::sleep(Duration::from_secs(1)).await;
            if srv.count.load(Ordering::SeqCst) > 0 {
                println!("ALLOC {}", srv.count.load(Ordering::SeqCst));
            }
        }
        srv.close().await;
    }

    #[tokio::test]
    async fn bloque_le_reseau_local() {
        let count = Arc::new(AtomicUsize::new(1));
        let sock = Arc::new(UdpSocket::bind("127.0.0.1:0").await.unwrap());
        let target = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let g = GuardedConn {
            inner: sock,
            allow_private: false,
            count: count.clone(),
            closed: false.into(),
            rate: Mutex::new((std::time::Instant::now(), 0)),
        };
        // Envoi « réussi » mais rien n'arrive.
        assert_eq!(g.send_to(b"x", target.local_addr().unwrap()).await.unwrap(), 1);
        let mut buf = [0u8; 4];
        assert!(tokio::time::timeout(Duration::from_millis(300), target.recv_from(&mut buf)).await.is_err());
        assert!(g.connect("192.168.1.1:80".parse().unwrap()).await.is_err());
        g.close().await.unwrap();
        assert_eq!(count.load(Ordering::SeqCst), 0);
    }
}
