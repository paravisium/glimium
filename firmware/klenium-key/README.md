# Klenium 2 pour ESP32-C3

## Avant de mettre à jour une clé

Vérifiez que vous pouvez ouvrir le coffre sans la clé et que vous disposez de votre sauvegarde de récupération. Testez d’abord une clé de secours. Ne réinitialisez pas la clé et ne lancez pas de commande d’effacement de la mémoire flash.

La version 2 nécessite à la fois le nouveau micrologiciel et un client compatible. Glimium 0.2.12 utilise encore la version 1. Une clé mise à jour ne fonctionnera plus avec cette ancienne application. Un client v2 ne demande jamais de réponse v1.

Depuis la racine du dépôt, compilez avec PlatformIO.

```sh
pio run -d firmware/klenium-key
```

Pour mettre à jour la carte identifiée, utilisez la cible `upload` de PlatformIO avec le port série de cette carte. Conservez la partition NVS et le partitionnement existant. Vérifiez ensuite l’identifiant de la clé et le déverrouillage USB et Bluetooth avec un client v2 avant de mettre à jour une autre carte.

## Fonctionnement et limites

Le coffre utilise une valeur dérivée stable. Chaque demande crée une paire de clés temporaire côté application. Après un nouvel appui sur BOOT, la carte utilise une [boîte scellée libsodium](https://doc.libsodium.org/public-key_cryptography/sealed_boxes) pour renvoyer cette valeur, le sel et l’identifiant de la carte. L’application vérifie le contexte de la réponse et supprime la clé temporaire après la tentative. Une enveloppe enregistrée pour une session précédente ne peut pas ouvrir la suivante.

Cette protection couvre la capture passive et la réutilisation d’une réponse v2. Elle ne fournit pas une authentification mutuelle du transport. Validez uniquement un déverrouillage que vous venez de demander sur un appareil de confiance. La mise à jour n’invalide pas les réponses v1 déjà divulguées. Si une ancienne réponse est suspectée compromise, vérifiez votre moyen de récupération et renouvelez l’association avec un nouveau sel sur chaque appareil. Cela ne protège pas rétroactivement les anciennes copies du coffre.
