# Paravisium — organisation et modèle économique

Référence interne. Site public : `../paravisium-site/`.

## Vision

**Paravisium** est l’organisation qui porte plusieurs applications (Glimium aujourd’hui, d’autres demain), une infra commune (relais, appels, stockage) et une promesse unique : **logiciels libres, gratuits, sans pub ni revente de données**, financés par ceux qui peuvent contribuer.

## Forme juridique (cible)

- **Association loi 1901** à but non lucratif.
- Deux fondateurs minimum ; direction bénévole tant qu’il n’y a pas de salariés.
- **Intérêt général** : rescrit fiscal pour reçus de dons (France). **Pas de reçu fiscal avant agrément.**

## Quatre engagements (produit)

1. Tout est **gratuit** pour tous (quotas anti-abus seulement).
2. **Zéro publicité**, pas de profilage commercial.
3. **Code ouvert** (licence par dépôt).
4. **Comptes publics** chaque année.

## Comment ça se finance

| Levier | Usage |
|--------|--------|
| Dons ponctuels | Infra + développement |
| Adhésions / dons réguliers | Membres **Klenium** (gouvernance, pas de features) |
| Mécénat / subventions | Piste moyen terme (vie privée, logiciel libre) |
| Services pro (optionnel) | Relais dédiés, support — **sans** retirer le gratuit public |

Hypothèse à mesurer : frais fixes association + infra de base ~ **60 €/mois** ; équilibre possible avec une poignée de donateurs réguliers si une petite fraction des utilisateurs contribue.

## Klenium

- Nom de la **communauté des soutiens** Paravisium (membres + donateurs).
- Salon avec l’équipe, badge, **voix à l’assemblée générale**.
- Glimium reste identique pour tout le monde.

## Feuille de route

1. Statuts (objet : vie privée, logiciels libres, éducation numérique).
2. Déclaration association → compléter les mentions légales du site.
3. Page de dons réelle + `contact@paravisium.com` (Email Routing Cloudflare).
4. Mise en ligne **paravisium.com** (Pages).
5. Web app sur **glimium.paravisium.com**.
6. Liens « soutenir / à propos » dans Glimium → Paravisium.

Mise en ligne : [PARAVISIUM-DEPLOI.md](PARAVISIUM-DEPLOI.md). Binaires : [PUBLIER.md](PUBLIER.md). Statuts (ébauche) : [PARAVISIUM-STATUTS-EBauche.md](PARAVISIUM-STATUTS-EBauche.md).

## iOS (rappel)

- Installation immédiate : PWA Safari (bulle d’aide dans l’app).
- Binaire : CI GitHub → IPA sideload.
- Notifications avec app fermée : service push à prévoir (limitation Apple en arrière-plan).
