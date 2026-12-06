# Site paravisium.com (fondation)

Vitrine statique FR/EN, sans cookie ni traceur. **Hébergée sur le LXC Paravisium** via tunnel Cloudflare — plus sur Pages.

## Déploiement

Depuis la racine Glimium :

```bash
bash scripts/deploy-paravisium.sh          # www + stub code
bash scripts/deploy-paravisium.sh --glimium # + web app
```

Cible : CT **120** `root@192.168.1.120:/opt/paravisium/` (voir `docs/PARAVISIUM-DEPLOI.md`).

## Sous-domaines

| Hôte | Rôle |
|------|------|
| `paravisium.com` | Fondation |
| `glimium.paravisium.com` | App + mises à jour |
| `code.paravisium.com` | Forge (stub → Gitea/Forgejo plus tard) |

## À compléter

1. DNS CNAME vers le tunnel (doc déploiement).
2. Page de dons Paravisium (propre Ko-fi / HelloAsso).
3. Email `contact@` (Email Routing validé).
4. Mentions légales après déclaration association.
