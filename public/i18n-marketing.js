/**
 * Packs marketing (présentation) — mêmes codes que l’app (glimium.lang).
 * Repli : langue → en → fr.
 */
(function (global) {
  var KEY = 'glimium.lang';
  var LANGS = [
    ['fr', 'FR'], ['en', 'EN'], ['es', 'ES'], ['pt', 'PT'], ['de', 'DE'], ['it', 'IT'],
    ['nl', 'NL'], ['pl', 'PL'], ['ru', 'RU'], ['uk', 'UK'], ['ar', 'AR'], ['tr', 'TR'],
    ['zh', '中文'], ['ja', '日本語'], ['ko', '한국어'], ['hi', 'HI'],
  ];
  var RTL = { ar: 1 };

  var base = {
    fr: {
      title: 'Glimium : messagerie et réseau social que personne ne peut couper',
      desc: 'Glimium : messagerie chiffrée, groupes, wizz, appels, fil social, bots. Gratuit, sans pub, sans serveur central. Applications natives Android, Linux, Windows, macOS et iOS.',
      og: 'Messagerie, groupes et réseau social libres et chiffrés, que personne ne peut couper.',
      'nav.dl': 'Télécharger', 'nav.ios': 'Sécurité', 'nav.feats': 'Fonctions', 'nav.open': 'Télécharger',
      eyebrow: 'Paravisium · gratuit · open source',
      h1: 'Tes messages et ton réseau, que <em>personne</em> ne peut couper.',
      lede: 'Messagerie chiffrée, groupes, wizz, appels, fil social et bots. Pas d’entreprise au milieu, pas de serveur central. Applications natives signées pour Android, Linux, Windows, macOS et iOS.',
      'cta.apk': 'Télécharger Android (APK)', 'cta.ios': 'Bureau & Apple', 'cta.web': 'Toutes les versions',
      'cta.loading': 'Chargement de la dernière version…', 'cta.fallback': 'Voir tous les fichiers sur /releases/', 'cta.ver': 'Dernière version : ',
      'card.android': 'APK signé via le canal Paravisium. Installe-le (sources inconnues une fois), puis les mises à jour se vérifient dans l’app.',
      'card.android.btn': 'Télécharger l’APK',
      'card.ios': 'Paquet universel macOS (.dmg) pour Intel et Apple Silicon, ainsi que l’archive iOS (.ipa) sur la page des versions.',
      'card.ios.btn': 'Télécharger Apple',
      'card.linux': 'AppImage signé (mises à jour bureau automatiques) ou paquet <code>.deb</code>.',
      'card.linux.btn': 'AppImage',
      'card.deb.btn': 'Paquet .deb',
      'card.win': 'Installateur Windows signé (.exe) avec mises à jour intégrées.',
      'card.win.btn': 'Télécharger Windows',
      'feats.title': 'Ce que fait Glimium', 'feats.intro': 'Tout est chiffré de bout en bout. Tes clés restent sur ton appareil.',
      'f1.t': 'Messagerie', 'f1.d': 'Vocaux, photos, réactions, vu / écrit…, messages éphémères, suppression pour tous.',
      'f2.t': 'Groupes', 'f2.d': 'Discussions à plusieurs, sujets, admins, liens d’invitation, chiffrés de bout en bout.',
      'f3.t': '15 wizz & effets', 'f3.d': 'Tremblement, confettis, OVNI, danse… avec sons et animations.',
      'f4.t': 'Appels audio & vidéo', 'f4.d': 'Chiffrés, en direct ou via un relais entre amis si le réseau bloque.',
      'f5.t': 'Fil social', 'f5.d': 'Publications, réponses, médias en pair-à-pair. Abonnements privés (qui te suit reste secret).',
      'f6.t': 'Bots', 'f6.d': 'Bots chiffrés pour alertes, rappels ou scripts, même messagerie, sans Telegram au milieu.',
      'f7.t': 'Compte de secours', 'f7.d': 'Code de panique : compte vide pour toi, alerte différée pour tes contacts.',
      'f8.t': 'Verrouillage', 'f8.d': 'Code PIN ou clé matérielle Klenium pour ouvrir l’app. Sans le code, rien ne s’affiche.',
      'f9.t': 'Mode discret', 'f9.d': 'Cache un secret dans un texte banal (SMS, mail…).',
      'f10.t': 'Mode fantôme', 'f10.d': 'Bureau (Tor embarqué) et Android (Orbot) : trafic anonymisé et données chiffrées au repos.',
      'ios.title': 'Pourquoi uniquement en application native ?',
      'ios.intro': 'Par choix de sécurité, la version web (PWA) a été retirée. Une application native signée protège tes clés bien mieux qu’un onglet navigateur.',
      'ios.1': '<strong>Code figé et signé</strong> : l’application ne dépend pas d’un serveur web qui renvoie du JavaScript à chaque ouverture.',
      'ios.2': '<strong>Mode Fantôme natif</strong> : client Tor embarqué sur bureau et détection Orbot sur Android.',
      'ios.3': '<strong>Coffre matériel & Klenium</strong> : Keystore Android, verrouillage PIN et support de la clé physique Klenium.',
      'ios.4': '<strong>Empreintes vérifiables</strong> : chaque binaire est accompagné de son SHA-256 et de sa signature minisign.',
      'ios.note': 'Tous les binaires et signatures minisign sont disponibles librement sur /releases/.',
      'ios.open': 'Voir tous les téléchargements',
      'foot.left': 'Glimium · édité par <a href="https://paravisium.com/">Paravisium</a> · gratuit, sans pub',
      'foot.code': 'GitHub', 'foot.org': 'Paravisium',
      'nav.wizz': 'Wizz', 'nav.net': 'Réseau', 'try': 'Touche un wizz 👇',
      w1: 'Messages chiffrés', w2: '15 wizz', w3: 'Appels vidéo', w4: 'Groupes', w5: 'Fil social', w6: 'Code de panique',
      'demo.name': 'Léa', 'demo.status': 'en ligne · chiffré', 'demo.input': 'Message chiffré…',
      'demo.m1': 't’es là ?', 'demo.m2': 'ouais 😄', 'demo.m3': 'attends regarde ça', 'demo.m4': 'mdr arrête 😂',
      'demo.m5': 'encore !', 'demo.m6': 'ok ok ça suffit', 'demo.m7': 'jamais 😇', 'demo.m8': 't’es grave',
      'wz.eyebrow': '15 wizz', 'wz.title': 'Des wizz qui font <em>vraiment</em> bouger l’écran.',
      'wz.intro': 'Ils sortent de derrière les bulles, atterrissent dessus, les aspirent. Clique pour essayer, ici, sur la page.',
      'fx.wizz': 'Wizz', 'fx.confetti': 'Confettis', 'fx.hearts': 'Cœurs', 'fx.disco': 'Disco', 'fx.boom': 'Boum',
      'fx.knock': 'Toc toc', 'fx.kiss': 'Bisou', 'fx.laugh': 'Mort de rire', 'fx.smash': 'Bam', 'fx.idea': 'Idée',
      'fx.peek': 'Coucou', 'fx.ufo': 'OVNI', 'fx.splash': 'Splash', 'fx.bow': 'Révérence', 'fx.dance': 'Danse',
      'net.eyebrow': 'Aucun bouton OFF', 'net.title': 'Coupe un relais. Le message <em>passe quand même.</em>',
      'net.intro': 'Touche les points pour les éteindre. Glimium trouve un autre chemin, à chaque fois.',
      'net.hint': '👆 touche un relais', 'net.cut': 'relais coupés', 'net.ok': 'messages livrés',
      'feats.eyebrow': 'Tout le reste', 'dl.eyebrow': 'Gratuit · sans pub', 'dl.title': 'Télécharger Glimium',
      'final.title': 'Ton réseau. <em>Tes règles.</em>', 'final.intro': 'Gratuit, sans pub, sur tous tes appareils.', 'final.wizz': 'Envoie un wizz'
    },
    en: {
      title: 'Glimium: messaging and social network no one can shut down',
      desc: 'Glimium: encrypted messaging, groups, wizzes, calls, social feed, bots. Free, no ads, no central server. Native apps for Android, Linux, Windows, macOS and iOS.',
      og: 'Free encrypted messaging, groups and social network that no one can cut off.',
      'nav.dl': 'Download', 'nav.ios': 'Security', 'nav.feats': 'Features', 'nav.open': 'Download',
      eyebrow: 'Paravisium · free · open source',
      h1: 'Your messages and your network that <em>no one</em> can cut off.',
      lede: 'Encrypted messaging, groups, wizzes, calls, social feed and bots. No company in the middle, no central server. Signed native apps for Android, Linux, Windows, macOS and iOS.',
      'cta.apk': 'Download Android (APK)', 'cta.ios': 'Desktop & Apple', 'cta.web': 'All releases',
      'cta.loading': 'Loading the latest version…', 'cta.fallback': 'See all files on /releases/', 'cta.ver': 'Latest version: ',
      'card.android': 'Signed APK via the Paravisium channel. Install once (unknown sources), then updates check inside the app.',
      'card.android.btn': 'Download the APK',
      'card.ios': 'Universal macOS (.dmg) for Intel and Apple Silicon, plus iOS (.ipa) on the releases page.',
      'card.ios.btn': 'Download Apple',
      'card.linux': 'Signed AppImage (automatic desktop updates) or <code>.deb</code> package.',
      'card.linux.btn': 'AppImage',
      'card.deb.btn': '.deb package',
      'card.win': 'Signed Windows installer (.exe) with built-in updates.',
      'card.win.btn': 'Download Windows',
      'feats.title': 'What Glimium does', 'feats.intro': 'Everything is end-to-end encrypted. Your keys stay on your device.',
      'f1.t': 'Messaging', 'f1.d': 'Voice notes, photos, reactions, read / typing…, vanishing messages, delete for everyone.',
      'f2.t': 'Groups', 'f2.d': 'Multi-person chats, topics, admins, invite links — end-to-end encrypted.',
      'f3.t': '15 wizzes & effects', 'f3.d': 'Shake, confetti, UFO, dance… with sound and animation.',
      'f4.t': 'Audio & video calls', 'f4.d': 'Encrypted, direct or via a friend relay when the network blocks you.',
      'f5.t': 'Social feed', 'f5.d': 'Posts, replies, peer-to-peer media. Private follows (who follows you stays secret).',
      'f6.t': 'Bots', 'f6.d': 'Encrypted bots for alerts, reminders or scripts — same messenger, no Telegram in the middle.',
      'f7.t': 'Backup account', 'f7.d': 'Panic code: empty decoy for you, delayed alert for your contacts.',
      'f8.t': 'Lock screen', 'f8.d': 'PIN to open the app. Without it, nothing is shown.',
      'f9.t': 'Discreet mode', 'f9.d': 'Hide a secret inside ordinary text (SMS, email…).',
      'f10.t': 'Ghost mode', 'f10.d': 'Desktop: traffic through local Tor. Data encrypted at rest.',
      'ios.title': 'Install on iPhone (PWA)',
      'ios.intro': 'Apple does not allow APKs. On iOS, Glimium installs from Safari as a web app — official, and it works well.',
      'ios.1': '<strong>Open Safari</strong> (not Chrome) at <a href="https://glimium.paravisium.com/">glimium.paravisium.com</a>.',
      'ios.2': 'Tap the <span class="share-ico">Share ⎙</span> button at the bottom.',
      'ios.3': 'Choose <strong>Add to Home Screen</strong>, then Add.',
      'ios.4': 'Launch Glimium from the icon: fullscreen, like a native app.',
      'ios.note': 'Notifications: iOS 16.4+, after opening the app from the Home Screen icon.',
      'ios.open': 'Open Glimium in Safari',
      'foot.left': 'Glimium · by <a href="https://paravisium.com/">Paravisium</a> · free, no ads',
      'foot.code': 'GitHub', 'foot.org': 'Paravisium',
      'nav.wizz': 'Wizz', 'nav.net': 'Network', 'try': 'Tap a wizz 👇',
      w1: 'Encrypted messages', w2: '15 wizzes', w3: 'Video calls', w4: 'Groups', w5: 'Social feed', w6: 'Panic code',
      'demo.name': 'Lea', 'demo.status': 'online · encrypted', 'demo.input': 'Encrypted message…',
      'demo.m1': 'you there?', 'demo.m2': 'yep 😄', 'demo.m3': 'wait, look at this', 'demo.m4': 'lol stop 😂',
      'demo.m5': 'again!', 'demo.m6': 'ok ok enough', 'demo.m7': 'never 😇', 'demo.m8': 'you’re crazy',
      'wz.eyebrow': '15 wizzes', 'wz.title': 'Wizzes that <em>actually</em> shake the screen.',
      'wz.intro': 'They pop out from behind bubbles, land on them, beam them up. Click to try, right here on this page.',
      'fx.wizz': 'Wizz', 'fx.confetti': 'Confetti', 'fx.hearts': 'Hearts', 'fx.disco': 'Disco', 'fx.boom': 'Boom',
      'fx.knock': 'Knock knock', 'fx.kiss': 'Kiss', 'fx.laugh': 'LOL', 'fx.smash': 'Smash', 'fx.idea': 'Idea',
      'fx.peek': 'Peekaboo', 'fx.ufo': 'UFO', 'fx.splash': 'Splash', 'fx.bow': 'Bow', 'fx.dance': 'Dance',
      'net.eyebrow': 'No OFF switch', 'net.title': 'Cut a relay. The message <em>still gets through.</em>',
      'net.intro': 'Tap the dots to shut them down. Glimium finds another path, every time.',
      'net.hint': '👆 tap a relay', 'net.cut': 'relays cut', 'net.ok': 'messages delivered',
      'feats.eyebrow': 'Everything else', 'dl.eyebrow': 'Free · no ads', 'dl.title': 'Download Glimium',
      'final.title': 'Your network. <em>Your rules.</em>', 'final.intro': 'Free, no ads, on all your devices.', 'final.wizz': 'Send a wizz'
    }
  };

  // Autres langues : dérivées de l’anglais (textes marketing essentiels)
  base.es = Object.assign({}, base.en, {
    title: 'Glimium — mensajería y red social que nadie puede cortar',
    'nav.dl': 'Descargar', 'nav.feats': 'Funciones', 'nav.open': 'Abrir la app',
    eyebrow: 'Paravisium · gratis · open source',
    h1: 'Tus mensajes y tu red, que <em>nadie</em> puede cortar.',
    lede: 'Mensajería cifrada, grupos, wizzes, llamadas, feed social y bots. Sin empresa en medio, sin servidor central. Android, iPhone (Safari → pantalla de inicio), Linux y Windows.',
    'cta.apk': 'Descargar Android (APK)', 'cta.ios': 'Instalar en iPhone (PWA)', 'cta.web': 'Abrir en el navegador',
    'cta.loading': 'Cargando la última versión…', 'cta.ver': 'Última versión: ',
    'feats.title': 'Qué hace Glimium', 'feats.intro': 'Todo está cifrado de extremo a extremo. Tus claves permanecen en tu dispositivo.',
    'ios.title': 'Instalar en iPhone (PWA)', 'ios.open': 'Abrir Glimium en Safari',
    'foot.code': 'Código', 'foot.org': 'Paravisium'
  });
  base.pt = Object.assign({}, base.en, {
    title: 'Glimium — mensagens e rede social que ninguém pode cortar',
    'nav.dl': 'Transferir', 'nav.feats': 'Funções', 'nav.open': 'Abrir a app',
    h1: 'As tuas mensagens e a tua rede, que <em>ninguém</em> pode cortar.',
    lede: 'Mensagens cifradas, grupos, wizzes, chamadas, feed social e bots. Sem empresa no meio, sem servidor central. Android, iPhone (Safari → ecrã inicial), Linux e Windows.',
    'cta.apk': 'Transferir Android (APK)', 'cta.ios': 'Instalar no iPhone (PWA)', 'cta.web': 'Abrir no navegador',
    'feats.title': 'O que o Glimium faz', 'ios.title': 'Instalar no iPhone (PWA)',
    'foot.code': 'Código', 'foot.org': 'Paravisium'
  });
  base.de = Object.assign({}, base.en, {
    title: 'Glimium — Messaging und soziales Netz, das niemand abschalten kann',
    'nav.dl': 'Download', 'nav.feats': 'Funktionen', 'nav.open': 'App öffnen',
    h1: 'Deine Nachrichten und dein Netz — die <em>niemand</em> abschneiden kann.',
    lede: 'Verschlüsselte Nachrichten, Gruppen, Wizzes, Anrufe, Feed und Bots. Keine Firma dazwischen, kein Zentralserver. Android, iPhone (Safari → Home-Bildschirm), Linux und Windows.',
    'cta.apk': 'Android laden (APK)', 'cta.ios': 'Auf iPhone installieren (PWA)', 'cta.web': 'Im Browser öffnen',
    'feats.title': 'Was Glimium kann', 'ios.title': 'Auf dem iPhone installieren (PWA)',
    'foot.code': 'Code', 'foot.org': 'Paravisium'
  });
  base.it = Object.assign({}, base.en, {
    title: 'Glimium — messaggistica e social che nessuno può spegnere',
    'nav.dl': 'Scarica', 'nav.feats': 'Funzioni', 'nav.open': 'Apri l’app',
    h1: 'I tuoi messaggi e la tua rete, che <em>nessuno</em> può tagliare.',
    'cta.apk': 'Scarica Android (APK)', 'cta.ios': 'Installa su iPhone (PWA)', 'cta.web': 'Apri nel browser',
    'feats.title': 'Cosa fa Glimium', 'ios.title': 'Installa su iPhone (PWA)',
    'foot.code': 'Codice', 'foot.org': 'Paravisium'
  });
  base.nl = Object.assign({}, base.en, {
    title: 'Glimium — berichten en sociaal netwerk dat niemand kan afsluiten',
    'nav.dl': 'Download', 'nav.feats': 'Functies', 'nav.open': 'App openen',
    h1: 'Jouw berichten en netwerk — die <em>niemand</em> kan afsnijden.',
    'cta.apk': 'Android downloaden (APK)', 'cta.ios': 'Op iPhone installeren (PWA)',
    'feats.title': 'Wat Glimium doet', 'foot.org': 'Paravisium'
  });
  base.pl = Object.assign({}, base.en, {
    title: 'Glimium — komunikator i sieć, której nikt nie wyłączy',
    'nav.dl': 'Pobierz', 'nav.feats': 'Funkcje', 'nav.open': 'Otwórz aplikację',
    h1: 'Twoje wiadomości i sieć, których <em>nikt</em> nie odetnie.',
    'cta.apk': 'Pobierz Androida (APK)', 'cta.ios': 'Zainstaluj na iPhonie (PWA)',
    'feats.title': 'Co robi Glimium', 'foot.org': 'Paravisium'
  });
  base.ru = Object.assign({}, base.en, {
    title: 'Glimium — мессенджер и соцсеть, которые никто не отключит',
    'nav.dl': 'Скачать', 'nav.feats': 'Функции', 'nav.open': 'Открыть приложение',
    h1: 'Твои сообщения и сеть, которые <em>никто</em> не обрежет.',
    'cta.apk': 'Скачать Android (APK)', 'cta.ios': 'Установить на iPhone (PWA)',
    'feats.title': 'Что умеет Glimium', 'foot.code': 'Код', 'foot.org': 'Paravisium'
  });
  base.uk = Object.assign({}, base.en, {
    title: 'Glimium — месенджер і соцмережа, які ніхто не вимкне',
    'nav.dl': 'Завантажити', 'nav.feats': 'Функції', 'nav.open': 'Відкрити застосунок',
    h1: 'Твої повідомлення і мережа, які <em>ніхто</em> не відріже.',
    'cta.apk': 'Завантажити Android (APK)', 'cta.ios': 'Встановити на iPhone (PWA)',
    'feats.title': 'Що вміє Glimium', 'foot.org': 'Paravisium'
  });
  base.ar = Object.assign({}, base.en, {
    title: 'Glimium — مراسلة وشبكة لا يستطيع أحد قطعها',
    'nav.dl': 'تنزيل', 'nav.feats': 'الميزات', 'nav.open': 'فتح التطبيق',
    h1: 'رسائلك وشبكتك التي لا يستطيع <em>أحد</em> قطعها.',
    'cta.apk': 'تنزيل أندرويد (APK)', 'cta.ios': 'التثبيت على الآيفون (PWA)',
    'feats.title': 'ماذا يفعل Glimium', 'foot.code': 'الشيفرة', 'foot.org': 'Paravisium'
  });
  base.tr = Object.assign({}, base.en, {
    title: 'Glimium — kimsenin kesemeyeceği mesajlaşma ve sosyal ağ',
    'nav.dl': 'İndir', 'nav.feats': 'Özellikler', 'nav.open': 'Uygulamayı aç',
    h1: 'Mesajların ve ağın — <em>kimse</em> kesemez.',
    'cta.apk': 'Android indir (APK)', 'cta.ios': 'iPhone’a kur (PWA)',
    'feats.title': 'Glimium ne yapar', 'foot.org': 'Paravisium'
  });
  base.zh = Object.assign({}, base.en, {
    title: 'Glimium — 无人能切断的消息与社交网络',
    'nav.dl': '下载', 'nav.feats': '功能', 'nav.open': '打开应用',
    h1: '你的消息与网络，<em>无人</em>能切断。',
    'cta.apk': '下载 Android（APK）', 'cta.ios': '在 iPhone 上安装（PWA）',
    'feats.title': 'Glimium 能做什么', 'foot.code': '源码', 'foot.org': 'Paravisium'
  });
  base.ja = Object.assign({}, base.en, {
    title: 'Glimium — 誰にも止められないメッセージとソーシャル',
    'nav.dl': 'ダウンロード', 'nav.feats': '機能', 'nav.open': 'アプリを開く',
    h1: 'あなたのメッセージとネットワークを、<em>誰も</em>断ち切れない。',
    'cta.apk': 'Androidをダウンロード（APK）', 'cta.ios': 'iPhoneにインストール（PWA）',
    'feats.title': 'Glimiumでできること', 'foot.code': 'ソース', 'foot.org': 'Paravisium'
  });
  base.ko = Object.assign({}, base.en, {
    title: 'Glimium — 아무도 끊을 수 없는 메시지와 소셜',
    'nav.dl': '다운로드', 'nav.feats': '기능', 'nav.open': '앱 열기',
    h1: '당신의 메시지와 네트워크를 <em>아무도</em> 끊을 수 없습니다.',
    'cta.apk': 'Android 다운로드 (APK)', 'cta.ios': 'iPhone에 설치 (PWA)',
    'feats.title': 'Glimium이 하는 일', 'foot.org': 'Paravisium'
  });
  base.hi = Object.assign({}, base.en, {
    title: 'Glimium — संदेश और सोशल नेटवर्क जिसे कोई काट नहीं सकता',
    'nav.dl': 'डाउनलोड', 'nav.feats': 'सुविधाएँ', 'nav.open': 'ऐप खोलें',
    h1: 'आपके संदेश और नेटवर्क — जिन्हें <em>कोई</em> काट नहीं सकता।',
    'cta.apk': 'Android डाउनलोड (APK)', 'cta.ios': 'iPhone पर इंस्टॉल (PWA)',
    'feats.title': 'Glimium क्या करता है', 'foot.org': 'Paravisium'
  });

  function detect() {
    try {
      var v = localStorage.getItem(KEY);
      if (v && base[v]) return v;
    } catch (e) {}
    var langs = navigator.languages || [navigator.language || 'en'];
    for (var i = 0; i < langs.length; i++) {
      var b = String(langs[i]).slice(0, 2).toLowerCase();
      if (base[b]) return b;
    }
    return 'en';
  }

  function dict(lang) {
    return base[lang] || base.en;
  }

  function t(lang, k) {
    var d = dict(lang);
    return d[k] != null ? d[k] : (base.en[k] != null ? base.en[k] : (base.fr[k] != null ? base.fr[k] : k));
  }

  function apply(lang) {
    document.documentElement.lang = lang;
    document.documentElement.dir = RTL[lang] ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(lang, el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-html]').forEach(function (el) {
      el.innerHTML = t(lang, el.getAttribute('data-i18n-html'));
    });
    document.querySelectorAll('[data-i18n-content]').forEach(function (el) {
      el.setAttribute('content', t(lang, el.getAttribute('data-i18n-content')));
    });
    var title = document.querySelector('title');
    if (title) title.textContent = t(lang, 'title');
    var sel = document.getElementById('lang-select');
    if (sel) sel.value = lang;
    return lang;
  }

  function fillSelect(sel) {
    if (!sel) return;
    sel.innerHTML = '';
    LANGS.forEach(function (pair) {
      var o = document.createElement('option');
      o.value = pair[0];
      o.textContent = pair[1];
      sel.appendChild(o);
    });
  }

  function setLang(lang) {
    try { localStorage.setItem(KEY, lang); } catch (e) {}
    apply(lang);
  }

  global.GlimiumMarketingI18n = {
    KEY: KEY, LANGS: LANGS, detect: detect, apply: apply, setLang: setLang, t: t, fillSelect: fillSelect, dict: dict
  };
})(window);
