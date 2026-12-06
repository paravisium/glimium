/**
 * Grammaires du mode discret : des modèles de phrases de discussion ordinaire, avec des listes
 * de choix (prénoms, villes, plats, objets, activités…). Chaque choix porte quelques bits du secret.
 *
 * Règles pour enrichir les listes sans casser la relecture :
 *  - pas de doublon dans une même liste ;
 *  - pas de « . ! ? » à l'intérieur d'une option ;
 *  - en français, éviter qu'une option suive « de » si elle commence par une voyelle
 *    (d'où les activités qui commencent toutes par une consonne) ;
 *  - toute modification change le format : les anciens textes ne se relisent plus.
 *    Incrémenter GRAMMAR_VERSION et garder l'ancienne grammaire si des textes ont circulé.
 */

export type Part = string | readonly string[];
export type Grammar = readonly (readonly Part[])[];

export const GRAMMAR_VERSION = 2;

const cap = (l: readonly string[]) => l.map((s) => s.charAt(0).toUpperCase() + s.slice(1));

/* ───────────────────────── Français ───────────────────────── */

const PRENOM = ['Julie', 'Thomas', 'Camille', 'Nicolas', 'Léa', 'Hugo', 'Sarah', 'Lucas', 'Manon', 'Antoine', 'Chloé', 'Maxime', 'Inès', 'Julien', 'Emma', 'Romain', 'Clara', 'Mathieu', 'Laura', 'Kevin', 'Pauline', 'Alexandre', 'Marine', 'Théo', 'Océane', 'Quentin', 'Mélanie', 'Florian', 'Anaïs', 'Benjamin', 'Élodie', 'Yanis', 'Sophie', 'Karim', 'Amandine', 'Bastien', 'Lucie', 'Mehdi', 'Justine', 'Adrien', 'Charlotte', 'Vincent', 'Margaux', 'Sébastien', 'Nadia', 'Jérémy', 'Audrey', 'Baptiste', 'Fatou', 'Damien', 'Coralie', 'Rayan', 'Aurélie', 'Guillaume', 'Jade', 'Olivier', 'Sandrine', 'Paul', 'Yasmine', 'Cédric', 'Noémie', 'Fabien', 'Lina', 'Loïc'];

const VILLE = ['Paris', 'Lyon', 'Marseille', 'Toulouse', 'Nice', 'Nantes', 'Bordeaux', 'Lille', 'Rennes', 'Strasbourg', 'Montpellier', 'Grenoble', 'Dijon', 'Angers', 'Nîmes', 'Brest', 'Tours', 'Limoges', 'Amiens', 'Metz', 'Besançon', 'Perpignan', 'Orléans', 'Rouen', 'Caen', 'Nancy', 'Avignon', 'Poitiers', 'La Rochelle', 'Pau', 'Bayonne', 'Annecy', 'Chambéry', 'Valence', 'Troyes', 'Lorient', 'Quimper', 'Vannes', 'Saint-Malo', 'Biarritz', 'Colmar', 'Arles', 'Cannes', 'Antibes', 'Toulon', 'Laval', 'Reims', 'Clermont', 'Saint-Étienne', 'Calais', 'Dunkerque', 'Bruxelles', 'Genève', 'Lausanne', 'Montréal', 'Québec', 'Liège', 'Namur', 'Ajaccio', 'Bastia', 'Carcassonne', 'Albi', 'Sète', 'Vichy'];

const JOUR = ['ce matin', 'ce midi', 'cet après-midi', 'ce soir', 'hier', 'hier soir', "tout à l'heure", "aujourd'hui", 'avant-hier', 'cette nuit', 'en rentrant', 'en sortant du boulot', 'pendant la pause', 'vers midi', 'tôt ce matin', 'en fin de journée', 'hier midi', 'hier après-midi', 'lundi dernier', 'la semaine dernière', 'samedi dernier', 'dimanche dernier', 'à midi', 'en allant bosser', 'pendant le repas', 'il y a une heure', 'juste avant', 'au réveil', 'en promenant le chien', 'dans le métro', 'dans le bus', 'à la pause café'];

const DEPUIS = ['ce matin', 'midi', 'hier', 'hier soir', 'deux jours', 'une semaine', 'le réveil', 'ce week-end', 'des heures', 'lundi', 'le début de la semaine', 'cette nuit', "tout à l'heure", 'ce midi', 'trois jours', 'dix minutes'];

const FUTUR = ['ce soir', 'demain', 'ce week-end', 'samedi', 'dimanche', 'plus tard', 'mercredi', 'après le boulot', 'demain midi', 'vendredi soir', 'la semaine prochaine', 'lundi', 'jeudi', "dans l'après-midi", 'demain matin', 'mardi soir', 'samedi matin', 'dimanche soir', 'jeudi soir', 'demain soir', 'mardi', 'vendredi', 'mercredi après-midi', 'pendant les vacances', 'en fin de semaine', 'lundi soir', 'dans deux jours', 'le mois prochain', 'cet été', 'tout à l\'heure', 'samedi prochain', 'à la rentrée'];

const METEO = ['il pleut', 'il fait gris', 'il fait super beau', 'il fait froid', 'il y a du vent', 'il fait doux', 'il fait lourd', 'le ciel est tout bleu', 'il bruine', 'il fait un temps bizarre', 'il y a du brouillard', 'il caille', 'ça se couvre', 'il fait chaud', "il y a de l'orage", 'le soleil tape', 'il fait un froid de canard', 'il grêle', 'il neige', 'il fait nuageux', 'le temps est pourri', 'il y a un grand soleil', 'il fait frais', 'il fait humide', 'il pleut des cordes', 'ça se lève', 'il fait moche', 'il y a un arc-en-ciel', 'il fait trente degrés', 'il gèle', "le vent s'est levé", 'il fait un temps de printemps'];

const PLAT = ['des pâtes', 'une raclette', 'un kebab', 'des crêpes', 'une salade', 'une pizza', 'des sushis', 'un gratin', 'une soupe', 'des lasagnes', 'un burger', 'un couscous', 'un tajine', 'des tacos', 'une omelette', 'un poulet rôti', 'une quiche', 'des frites', 'un risotto', 'un croque-monsieur', 'une tartiflette', 'des nems', 'un curry', 'un pot-au-feu', 'des gaufres', 'une fondue', 'un bo bun', 'des moules', 'un hachis parmentier', 'une paëlla', 'des ravioles', 'un poke bowl', 'un tiramisu', 'des lentilles', 'un rôti', 'des pancakes', 'une galette', 'un cassoulet', 'une blanquette', 'un bœuf bourguignon', 'des falafels', 'un ramen', 'un gâteau au chocolat', 'une tarte aux pommes', 'des boulettes', 'un chili', 'une ratatouille', 'des spaghettis bolo', 'un wok', 'des samoussas', 'une pissaladière', 'un clafoutis', 'des huîtres', 'un steak frites', 'des cookies', 'une pizza maison', 'un taboulé', 'des endives au jambon', 'un bagel', 'une crêpe au sucre', 'un fondant', 'une pavlova', 'des madeleines', 'un smoothie'];

const LIEU = ['au boulot', 'chez ma sœur', 'au parc', 'en ville', 'chez moi', 'au marché', 'à la gare', 'au ciné', 'à la salle', 'chez mes parents', "au bord de l'eau", 'au centre commercial', 'à la médiathèque', 'au café du coin', 'chez le coiffeur', 'à la boulangerie', 'au supermarché', 'à la piscine', 'chez des amis', 'au resto', 'à la plage', 'à la fac', 'chez le médecin', 'au stade', 'à la poste', 'au bureau', 'chez mon frère', 'au garage', 'à la pharmacie', 'au musée', 'à la campagne', 'au concert', 'à la laverie', 'au karaoké', 'chez le dentiste', "à l'hôpital", 'au bowling', 'à la mairie', 'au zoo', 'au magasin de bricolage', 'à la fête foraine', 'au salon de thé', 'au club de foot', 'à la crèche', 'au lycée', 'chez le véto', 'à la banque', 'au cinéma en plein air', 'au skate park', 'à la brocante', 'au vide-grenier', "à l'aéroport", 'au port', 'à la montagne', 'au lac', 'au festival', 'chez ma tante', 'chez mon cousin', "au bar d'en bas", 'à la cantine', 'au parking', 'au marché de Noël', 'à la fromagerie', 'au jardin partagé'];

const ACTIV = ['ranger', 'faire les courses', 'dormir', 'cuisiner', 'faire du sport', 'bosser', 'lire', 'jouer', 'me reposer', 'faire le ménage', 'sortir le chien', 'bricoler', 'voir des potes', 'regarder un film', 'faire du vélo', 'jardiner', 'partir courir', 'faire une sieste', 'téléphoner à ma mère', "passer l'aspirateur", 'faire une lessive', 'passer au marché', 'réviser', 'répondre à mes mails', 'faire du yoga', 'partir nager', "sortir prendre l'air", 'ranger le garage', 'repeindre la chambre', 'faire des crêpes', 'jouer à la console', 'faire un puzzle', 'réparer le vélo', 'trier mes photos', 'faire un gâteau', 'filer à la salle', 'promener le chien', 'tondre la pelouse', 'faire du rangement', 'regarder le match', 'faire les soldes', 'filer au ciné', 'faire mes comptes', 'laver la voiture', 'rendre visite à mamie', 'faire de la muscu', 'bouquiner', 'dessiner', 'bosser mon espagnol', 'faire du tri', 'préparer le repas', 'coudre', 'faire du roller', 'mettre un podcast', 'jouer de la guitare', 'faire une rando', 'descendre à la plage', 'cuisiner un truc', 'traîner', 'me coucher tôt', 'faire la grasse mat', 'boire un café', 'voir la famille', 'bosser sur mon projet'];

const OBJET = ['un nouveau pull', 'des baskets', 'une plante', 'un livre', 'un parapluie', 'une lampe', 'des chaussettes', 'un sac à dos', 'une veste', 'un casque', 'un tapis', 'des bougies', 'une poêle', 'un jean', 'une écharpe', 'un bonnet', 'des lunettes de soleil', 'une montre', 'un coussin', 'un vélo', 'une cafetière', 'un jeu de société', 'des écouteurs', 'une affiche', 'un cadre photo', 'des gants', 'un short', 'une robe', 'un manteau', 'une chemise', 'des bottes', 'un chargeur', 'une tasse', 'un puzzle', 'une trottinette', 'un mixeur', 'un aspirateur', 'des draps', 'une couette', 'un miroir', 'un tabouret', 'une étagère', 'des crayons', 'un carnet', 'un agenda', 'une gourde', 'un thermos', 'des pinceaux', 'une guitare', 'un ballon', 'une raquette', 'un tapis de yoga', 'une valise', 'un porte-monnaie', "des boucles d'oreilles", 'un collier', 'un parfum', 'une crème solaire', 'un pyjama', 'des pantoufles', 'une couverture', 'un plaid', 'une enceinte', 'une clé USB'];

const SERIE = ["la série dont je t'ai parlé", 'un vieux film', 'un documentaire', 'un match', 'une émission de cuisine', "un film d'horreur", 'un dessin animé', 'une vidéo de chats', 'un film de science-fiction', 'une comédie', 'un concert en replay', 'une série coréenne', 'un thriller', "un film d'animation", "un reportage sur l'espace", 'une téléréalité', 'un vieux Disney', 'un western', 'un épisode de plus', 'une série policière', 'un film de Noël', 'un docu sur les requins', "un spectacle d'humour", 'un film français', 'un anime', 'une émission de jeux', 'un film de super-héros', 'une série médicale', 'un court-métrage', 'un clip', 'un film en noir et blanc', 'une mini-série'];

const SENTI = ['trop bien', 'pas mal', 'un peu long', 'franchement drôle', 'bizarre', 'génial', 'moyen', 'trop mignon', 'super', 'nul', 'incroyable', 'sympa', 'stressant', 'émouvant', 'pas terrible', 'vraiment cool', 'chouette', 'hyper drôle', 'un peu nul', 'bof', 'trop triste', 'grave bien', 'marrant', 'très beau', 'un peu lent', 'flippant', 'passionnant', 'bien fait', 'mignon tout plein', 'surprenant', 'ennuyeux', 'top'];

const PERS = ['ma mère', 'mon frère', 'ma voisine', 'mon cousin', 'ma collègue', 'mon pote Max', 'ma tante', 'mon coloc', 'ma sœur', 'mon père', 'mon oncle', 'ma cousine', 'mon voisin du dessus', 'mon collègue', 'ma grand-mère', 'mon parrain', 'ma belle-sœur', 'mon voisin', 'ma prof de yoga', 'mon meilleur pote', 'ma copine', 'mon chef', 'ma nièce', 'mon neveu', 'ma marraine', 'mon grand-père', 'ma coiffeuse', 'mon kiné', 'ma pharmacienne', 'mon prof de guitare', 'ma coloc', 'mon beau-frère'];

const FORME = ['crevé', 'en forme', 'à plat', 'de bonne humeur', 'un peu malade', 'motivé', 'pressé', 'tranquille', 'sur les rotules', 'de super humeur', 'fatigué', 'détendu', 'débordé', 'enrhumé', 'en retard partout', 'à fond', 'épuisé', 'au top', 'grognon', 'de mauvais poil', 'patraque', 'sur un petit nuage', 'speed', 'à la ramasse', 'zen', 'dans le gaz', 'à cran', 'content', 'stressé', 'raplapla', 'en pleine forme', 'ravi'];

const FIN = ['.', '!', '', ' 😄', ' 🙂', '…', ' 😅', ' haha', ' 😂', ' mdr', ' 👍', '!!', ' 😊', ' 🤷', ' ❤️', ' 🙈'];
const QFIN = [' ?', ' ?!', ' ? 😄', ' ? 🙂', '?', ' ??', ' ? 😅', ' ? haha'];

const JOURC = cap(JOUR);
const PERSC = cap(PERS);

export const FR: Grammar = [
  ['Ici ', METEO, ' depuis ', DEPUIS, FIN],
  ["J'ai mangé ", PLAT, ' ', LIEU, ' ', JOUR, FIN],
  [JOURC, " j'étais ", LIEU, ', ', METEO, FIN],
  ['On a regardé ', SERIE, ' ', JOUR, ", c'était ", SENTI, FIN],
  ["J'étais ", FORME, ' ', JOUR, FIN],
  ['Tu as des nouvelles de ', PERS, QFIN],
  ["J'ai croisé ", PERS, ' ', LIEU, ' ', JOUR, FIN],
  ['Faut que je passe ', LIEU, ' ', FUTUR, FIN],
  ['Ce week-end je vais surtout ', ACTIV, FIN],
  [PERSC, ' a fait ', PLAT, ", c'était ", SENTI, FIN],
  ['Tu fais quoi ', FUTUR, QFIN],
  ['Trop envie de manger ', PLAT, ' ', FUTUR, FIN],
  ['Pas eu le temps de ', ACTIV, ' ', JOUR, FIN],
  ['Bon, je file ', ACTIV, FIN],
  [PERSC, ' te passe le bonjour', FIN],
  ['Grosse journée ', LIEU, ', je suis ', FORME, FIN],
  ['Trop hâte de ', ACTIV, ' ', FUTUR, FIN],
  ['Il y avait du monde ', LIEU, ' ', JOUR, FIN],
  ['Tu as vu ', SERIE, QFIN],
  ['On se fait ', PLAT, ' ', FUTUR, QFIN],
  ['Comme ', METEO, ', je vais ', ACTIV, ' ', FUTUR, FIN],
  ['Rappelle-moi de passer ', LIEU, ' ', FUTUR, FIN],
  ["J'ai parlé avec ", PERS, ' ', JOUR, ", c'était ", SENTI, FIN],
  ['Je vais peut-être ', ACTIV, ' ', LIEU, ' ', FUTUR, FIN],
  [PRENOM, " m'a écrit ", JOUR, FIN],
  ['Tu te rappelles ', PRENOM, QFIN],
  [PRENOM, ' part à ', VILLE, ' ', FUTUR, FIN],
  ['On pourrait aller à ', VILLE, ' ', FUTUR, QFIN],
  ["J'ai acheté ", OBJET, ' ', LIEU, FIN],
  ['Il me faut ', OBJET, ' pour ', FUTUR, FIN],
  [PRENOM, ' et ', PRENOM, ' passent ', FUTUR, FIN],
  ["Tu connais quelqu'un à ", VILLE, QFIN],
  ["J'ai revu ", PRENOM, ' ', LIEU, ' ', JOUR, FIN],
  ["Il paraît qu'il fait beau à ", VILLE, FIN],
  ['Mon train pour ', VILLE, ' est en retard', FIN],
  [PERSC, " m'a offert ", OBJET, FIN],
  ['Tu veux ', OBJET, ' pour ton anniv', QFIN],
  ['Je suis ', LIEU, ' avec ', PRENOM, FIN],
  ['On mange ', PLAT, ' ', FUTUR, ', ça te va', QFIN],
  ['Pfff, ', METEO, ' encore', FIN],
  ["Coucou, t'es où ? Moi je suis ", LIEU, FIN],
  ['Je regarde ', SERIE, ' avec ', PRENOM, FIN],
  [PRENOM, ' a adoré ', SERIE, FIN],
  ["J'ai oublié ", OBJET, ' ', LIEU, FIN],
  ['Ça me dirait bien de ', ACTIV, ' ', FUTUR, FIN],
  ['Gros bisou, on se voit ', FUTUR, FIN],
  ['Je viens de finir ', SERIE, ", c'était ", SENTI, FIN],
  [PRENOM, ' cherche ', OBJET, ', tu en as un', QFIN],
];

/* ───────────────────────── English ───────────────────────── */

const NAME = ['Emma', 'Jack', 'Olivia', 'Harry', 'Sophie', 'Leo', 'Chloe', 'Noah', 'Mia', 'Oscar', 'Grace', 'Charlie', 'Ella', 'Alfie', 'Lily', 'George', 'Amelia', 'Freddie', 'Ruby', 'Archie', 'Isla', 'Jacob', 'Ava', 'Ethan', 'Zoe', 'Liam', 'Hannah', 'Sam', 'Lucy', 'Ben', 'Megan', 'Josh', 'Katie', 'Dan', 'Priya', 'Omar', 'Aisha', 'Tom', 'Rachel', 'Mike', 'Sarah', 'Chris', 'Laura', 'Ryan', 'Jess', 'Matt', 'Amy', 'Luke', 'Nina', 'Adam', 'Holly', 'Kai', 'Maya', 'Joe', 'Ellie', 'Max', 'Rosie', 'Will', 'Anna', 'Jamie', 'Fatima', 'Zak', 'Beth', 'Rory'];

const CITY = ['London', 'Manchester', 'Leeds', 'Bristol', 'Glasgow', 'Edinburgh', 'Cardiff', 'Belfast', 'Dublin', 'Liverpool', 'Brighton', 'Oxford', 'Cambridge', 'York', 'Bath', 'Newcastle', 'Sheffield', 'Nottingham', 'Leicester', 'Norwich', 'Exeter', 'Cork', 'Galway', 'Aberdeen', 'Inverness', 'Plymouth', 'Southampton', 'Coventry', 'Birmingham', 'Hull', 'New York', 'Boston', 'Chicago', 'Toronto', 'Vancouver', 'Montreal', 'Seattle', 'Denver', 'Austin', 'Portland', 'San Diego', 'Miami', 'Atlanta', 'Nashville', 'Sydney', 'Melbourne', 'Auckland', 'Perth', 'Brisbane', 'Wellington', 'Paris', 'Berlin', 'Amsterdam', 'Lisbon', 'Barcelona', 'Rome', 'Prague', 'Vienna', 'Copenhagen', 'Oslo', 'Madrid', 'Brussels', 'Zurich', 'Athens'];

const WHEN = ['this morning', 'at lunch', 'this afternoon', 'tonight', 'yesterday', 'last night', 'earlier', 'today', 'the day before yesterday', 'overnight', 'on the way home', 'after work', 'during my break', 'around noon', 'early this morning', 'at the end of the day', 'yesterday afternoon', 'last weekend', 'on Monday', 'last week', 'on Saturday', 'on Sunday', 'at breakfast', 'on my commute', 'over dinner', 'an hour ago', 'just now', 'when I woke up', 'while walking the dog', 'on the train', 'on the bus', 'at my coffee break'];

const LATER = ['tonight', 'tomorrow', 'this weekend', 'on Saturday', 'on Sunday', 'later', 'on Wednesday', 'after work', 'tomorrow at lunch', 'on Friday night', 'next week', 'on Monday', 'on Thursday', 'this afternoon', 'tomorrow morning', 'on Tuesday night', 'on Saturday morning', 'on Sunday night', 'on Thursday night', 'tomorrow night', 'on Tuesday', 'on Friday', 'on Wednesday afternoon', 'over the holidays', 'at the end of the week', 'on Monday night', 'in a couple of days', 'next month', 'this summer', 'in a bit', 'next Saturday', 'after the holidays'];

const WEATHER = ["it's raining", "it's grey", "it's gorgeous", "it's freezing", "it's windy", "it's mild", "it's muggy", 'the sky is clear', "it's drizzling", 'the weather is weird', "it's foggy", "it's chilly", "it's clouding over", "it's hot", "there's a storm", 'the sun is blazing', "it's bitterly cold", "it's hailing", "it's snowing", "it's cloudy", 'the weather is awful', "it's bright and sunny", "it's fresh", "it's damp", "it's pouring", "it's clearing up", "it's miserable", "there's a rainbow", "it's boiling", "it's icy", 'the wind has picked up', 'it feels like spring'];

const FOOD = ['pasta', 'pizza', 'a kebab', 'pancakes', 'a salad', 'sushi', 'a burger', 'soup', 'lasagna', 'curry', 'tacos', 'an omelette', 'roast chicken', 'fries', 'a risotto', 'a toastie', 'noodles', 'dumplings', 'a stew', 'waffles', 'fondue', 'a poke bowl', 'fish and chips', 'a wrap', 'ramen', 'a pie', 'chili', 'a quiche', 'bagels', 'a sandwich', 'stir fry', 'nachos', 'a roast dinner', "shepherd's pie", 'a jacket potato', 'beans on toast', 'a full breakfast', 'falafel', 'a tiramisu', 'chocolate cake', 'apple crumble', 'meatballs', 'a ratatouille', 'spaghetti bolognese', 'a fry-up', 'samosas', 'a cheesecake', 'brownies', 'oysters', 'steak and chips', 'cookies', 'homemade pizza', 'a couscous salad', 'mac and cheese', 'a bagel', 'crepes', 'a lava cake', 'a pavlova', 'scones', 'a smoothie', 'bao buns', 'pad thai', 'a burrito', 'a hot dog'];

const PLACE = ['at work', "at my sister's", 'at the park', 'in town', 'at home', 'at the market', 'at the station', 'at the cinema', 'at the gym', "at my parents'", 'by the river', 'at the mall', 'at the library', 'at the corner cafe', "at the hairdresser's", 'at the bakery', 'at the supermarket', 'at the pool', "at a friend's", 'at the restaurant', 'at the beach', 'at uni', "at the doctor's", 'at the stadium', 'at the post office', 'at the office', "at my brother's", 'at the garage', 'at the pharmacy', 'at the museum', 'in the countryside', 'at a concert', 'at the launderette', 'at karaoke', "at the dentist's", 'at the hospital', 'at the bowling alley', 'at the town hall', 'at the zoo', 'at the hardware store', 'at the funfair', 'at the tea room', 'at football practice', 'at the nursery', 'at school', "at the vet's", 'at the bank', 'at the outdoor cinema', 'at the skate park', 'at the flea market', 'at the car boot sale', 'at the airport', 'at the harbour', 'in the mountains', 'at the lake', 'at the festival', "at my aunt's", "at my cousin's", 'at the pub downstairs', 'at the canteen', 'in the car park', 'at the Christmas market', 'at the cheese shop', 'at the community garden'];

const DO = ['tidy up', 'do the shopping', 'sleep', 'cook', 'work out', 'work', 'read', 'play games', 'rest', 'clean the flat', 'walk the dog', 'do some DIY', 'see friends', 'watch a film', 'go cycling', 'do some gardening', 'go for a run', 'have a nap', 'call my mum', 'hoover', 'do the laundry', 'pop to the market', 'revise', 'answer my emails', 'do some yoga', 'go swimming', 'get some fresh air', 'sort out the garage', 'paint the bedroom', 'make pancakes', 'play on the console', 'do a puzzle', 'fix the bike', 'sort my photos', 'bake a cake', 'hit the gym', 'mow the lawn', 'have a clear-out', 'watch the match', 'hit the sales', 'go to the cinema', 'do my budget', 'wash the car', 'visit my nan', 'lift some weights', 'curl up with a book', 'draw', 'practise my Spanish', 'cook dinner', 'do some sewing', 'go skating', 'listen to a podcast', 'play the guitar', 'go hiking', 'head to the beach', 'make something nice', 'do nothing', 'go to bed early', 'have a lie-in', 'grab a coffee', 'see the family', 'work on my project', 'catch up on sleep', 'write a bit'];

const THING = ['a new jumper', 'trainers', 'a plant', 'a book', 'an umbrella', 'a lamp', 'socks', 'a backpack', 'a jacket', 'headphones', 'a rug', 'candles', 'a frying pan', 'jeans', 'a scarf', 'a beanie', 'sunglasses', 'a watch', 'a cushion', 'a bike', 'a coffee machine', 'a board game', 'earbuds', 'a poster', 'a photo frame', 'gloves', 'shorts', 'a dress', 'a coat', 'a shirt', 'boots', 'a charger', 'a mug', 'a jigsaw', 'a scooter', 'a blender', 'a hoover', 'sheets', 'a duvet', 'a mirror', 'a stool', 'a shelf', 'pencils', 'a notebook', 'a planner', 'a water bottle', 'a flask', 'paintbrushes', 'a guitar', 'a football', 'a racket', 'a yoga mat', 'a suitcase', 'a wallet', 'earrings', 'a necklace', 'perfume', 'sun cream', 'pyjamas', 'slippers', 'a blanket', 'a throw', 'a speaker', 'a USB stick'];

const SHOW = ['that show I told you about', 'an old movie', 'a documentary', 'a match', 'a cooking show', 'a horror film', 'a cartoon', 'a cat video', 'a sci-fi film', 'a comedy', 'a concert replay', 'a Korean drama', 'a thriller', 'an animated film', 'a space documentary', 'a reality show', 'an old Disney film', 'a western', 'one more episode', 'a crime series', 'a Christmas film', 'a shark documentary', 'a stand-up special', 'a French film', 'an anime', 'a game show', 'a superhero film', 'a hospital drama', 'a short film', 'a music video', 'a black and white film', 'a mini-series'];

const FEEL = ['great', 'not bad', 'a bit long', 'really funny', 'weird', 'amazing', 'so-so', 'super cute', 'fun', 'awful', 'incredible', 'nice', 'stressful', 'moving', 'meh', 'really cool', 'lovely', 'hilarious', 'a bit rubbish', 'alright', 'so sad', 'brilliant', 'funny', 'beautiful', 'a bit slow', 'scary', 'gripping', 'well made', 'adorable', 'surprising', 'boring', 'top'];

const WHO = ['my mum', 'my brother', 'my neighbour', 'my cousin', 'my colleague', 'my mate Max', 'my aunt', 'my flatmate', 'my sister', 'my dad', 'my uncle', 'my niece', 'the guy upstairs', 'my boss', 'my grandma', 'my godfather', 'my sister-in-law', 'my next-door neighbour', 'my yoga teacher', 'my best mate', 'my girlfriend', 'my manager', 'my nephew', 'my godmother', 'my grandad', 'my hairdresser', 'my physio', 'the pharmacist', 'my guitar teacher', 'my old flatmate', 'my brother-in-law', 'my boyfriend'];

const MOOD = ['exhausted', 'full of energy', 'wiped out', 'in a good mood', 'a bit sick', 'motivated', 'in a rush', 'chilled', 'shattered', 'in a great mood', 'tired', 'relaxed', 'swamped', 'full of cold', 'late for everything', 'fired up', 'knackered', 'on top form', 'grumpy', 'in a mood', 'under the weather', 'on cloud nine', 'hyper', 'all over the place', 'zen', 'half asleep', 'on edge', 'happy', 'stressed', 'drained', 'buzzing', 'delighted'];

const END = ['.', '!', '', ' 😄', ' 🙂', '…', ' 😅', ' haha', ' 😂', ' lol', ' 👍', '!!', ' 😊', ' 🤷', ' ❤️', ' 🙈'];
const QEND = ['?', '?!', '? 😄', '? 🙂', ' ?', '??', '? 😅', '? haha'];

const WHENC = cap(WHEN);
const WHOC = cap(WHO);

export const EN: Grammar = [
  ['Over here ', WEATHER, ' ', WHEN, END],
  ['I had ', FOOD, ' ', PLACE, ' ', WHEN, END],
  [WHENC, ' I was ', PLACE, ' and ', WEATHER, END],
  ['We watched ', SHOW, ' ', WHEN, ', it was ', FEEL, END],
  ['Feeling ', MOOD, ' ', WHEN, END],
  ['Any news from ', WHO, QEND],
  ['I ran into ', WHO, ' ', PLACE, ' ', WHEN, END],
  ['I have to be ', PLACE, ' ', LATER, END],
  ['This weekend I mostly want to ', DO, END],
  [WHOC, ' made ', FOOD, ', it was ', FEEL, END],
  ['What are you up to ', LATER, QEND],
  ['Craving ', FOOD, ' ', LATER, END],
  ["Didn't get time to ", DO, ' ', WHEN, END],
  ['Right, off to ', DO, END],
  [WHOC, ' says hi', END],
  ['Big day ', PLACE, ", I'm ", MOOD, END],
  ["Can't wait to ", DO, ' ', LATER, END],
  ['It was packed ', PLACE, ' ', WHEN, END],
  ['Have you seen ', SHOW, QEND],
  ['Shall we get ', FOOD, ' ', LATER, QEND],
  ['Since ', WEATHER, ", I'll ", DO, ' ', LATER, END],
  ['Remind me to call ', WHO, ' ', LATER, END],
  ['I talked to ', WHO, ' ', WHEN, ', it was ', FEEL, END],
  ['Might ', DO, ' ', PLACE, ' ', LATER, END],
  [NAME, ' texted me ', WHEN, END],
  ['Remember ', NAME, QEND],
  [NAME, ' is off to ', CITY, ' ', LATER, END],
  ['We could go to ', CITY, ' ', LATER, QEND],
  ['I bought ', THING, ' ', PLACE, END],
  ['I need to buy ', THING, END],
  [NAME, ' and ', NAME, ' are coming over ', LATER, END],
  ['Do you know anyone in ', CITY, QEND],
  ['I saw ', NAME, ' again ', PLACE, ' ', WHEN, END],
  ["Apparently it's sunny in ", CITY, END],
  ['My train to ', CITY, ' is late', END],
  [WHOC, ' got me ', THING, END],
  ['Do you want ', THING, ' for your birthday', QEND],
  ["I'm ", PLACE, ' with ', NAME, END],
  ["Let's have ", FOOD, ' ', LATER, ', ok', QEND],
  ['Ugh, ', WEATHER, ' again', END],
  ["Hey, where are you? I'm ", PLACE, END],
  ['Watching ', SHOW, ' with ', NAME, END],
  [NAME, ' loved ', SHOW, END],
  ['I left ', THING, ' ', PLACE, END],
  ["I'd love to ", DO, ' ', LATER, END],
  ['Big hug, see you ', LATER, END],
  ['Just finished ', SHOW, ', it was ', FEEL, END],
  [NAME, ' is looking for ', THING, ', have you got one', QEND],
];

/* ───────────────────────── Style « roman » ─────────────────────────
 * Un récit au passé : une phrase d'ouverture présente le personnage (prénom, genre, ville),
 * puis des phrases de récit, de décor et de dialogue qui gardent le même personnage.
 * Le genre est le premier choix : il fixe les accords (Elle/Il, -e) de tout le texte.
 */

export type Story = readonly { intro: Grammar; body: Grammar }[];

type G = 'f' | 'm';
/** Remplace {Il} {il} {e} {Elle…} selon le genre dans les morceaux littéraux. */
function gender(g: G, tpl: readonly Part[]): readonly Part[] {
  const sub = (s: string) =>
    s
      .replace(/\{Il\}/g, g === 'f' ? 'Elle' : 'Il')
      .replace(/\{il\}/g, g === 'f' ? 'elle' : 'il')
      .replace(/\{e\}/g, g === 'f' ? 'e' : '');
  return tpl.map((p) => (typeof p === 'string' ? sub(p) : p));
}

const R_PRENOM_F = ['Claire', 'Louise', 'Alice', 'Jeanne', 'Margot', 'Hélène', 'Lucie', 'Agathe', 'Rose', 'Juliette', 'Camille', 'Mathilde', 'Elsa', 'Nora', 'Anna', 'Léna', 'Suzanne', 'Victoire', 'Emma', 'Ines', 'Salomé', 'Adèle', 'Zoé', 'Judith', 'Marion', 'Lison', 'Yasmina', 'Chloé', 'Romane', 'Iris', 'Céleste', 'Maud'];
const R_PRENOM_M = ['Paul', 'Antoine', 'Louis', 'Victor', 'Simon', 'Gabriel', 'Jules', 'Arthur', 'Lucien', 'Étienne', 'Raphaël', 'Mathis', 'Hugo', 'Samuel', 'Basile', 'Martin', 'Félix', 'Adam', 'Noé', 'Armand', 'Malik', 'Tristan', 'Elias', 'Gaspard', 'Léon', 'Marius', 'Octave', 'Robin', 'Joseph', 'Aurèle', 'Bastien', 'Yanis'];
// Personnages secondaires : d'autres prénoms que ceux du héros, pour ne jamais créer d'homonyme.
const R_AUTRES = ['Colette', 'Denise', 'Odette', 'Simone', 'Yvette', 'Germaine', 'Lucienne', 'Huguette', 'Madeleine', 'Ginette', 'Renée', 'Josette', 'Paulette', 'Irène', 'Edith', 'Annick', 'Bernard', 'Gérard', 'Marcel', 'Pierre', 'Raymond', 'Maurice', 'René', 'André', 'Roger', 'Henri', 'Jacques', 'Gilbert', 'Lucien', 'Émile', 'Albert', 'Fernand'];
const R_NOMS = R_AUTRES.map((n, i) => `${n} ${i % 2 ? 'Garnier' : 'Morel'}`);
/** « de Colette Morel », « d'Odette Garnier » : élision devant une voyelle. */
const R_DE_NOMS = R_NOMS.map((n) => (/^[AEIOUÉÈÊÂÎÔÛ]/.test(n) ? `d'${n}` : `de ${n}`));

const R_VILLE = ['Lyon', 'Marseille', 'Bordeaux', 'Nantes', 'Lille', 'Brest', 'Rouen', 'Nancy', 'Dijon', 'Grenoble', 'Toulouse', 'Montpellier', 'Strasbourg', 'Rennes', 'Avignon', 'Saint-Malo', 'Biarritz', 'Annecy', 'Colmar', 'Arles', 'Sète', 'Vichy', 'Bruxelles', 'Genève', 'Lausanne', 'Montréal', 'Québec', 'Liège', 'Trieste', 'Lisbonne', 'Venise', 'Prague'];

const R_MOMENT = ['un matin de novembre', 'par un soir de pluie', "au début de l'été", "un dimanche d'hiver", 'à la tombée de la nuit', 'un lundi comme les autres', 'par le dernier train', 'sous une neige épaisse', 'un jour de grand vent', 'à la fin du mois d’août'.replace('’', "'"), 'un après-midi de brouillard', 'au petit matin', 'la veille de Noël', "par une nuit d'orage", 'un samedi de marché', 'au premier jour du printemps'];

const R_LIEU = ['dans la vieille gare', 'sur le quai désert', 'au bord du canal', 'devant la boulangerie fermée', 'dans le jardin abandonné', 'sous les arcades', 'près du phare', 'dans la librairie du coin', 'au sommet de la colline', 'devant la grille du parc', 'dans le couloir sombre', 'sur le pont de pierre', 'à la terrasse du café', 'dans la cuisine de la vieille maison', 'au fond du marché couvert', 'près de la fontaine', "dans la salle d'attente", 'sur la place de l’église'.replace('’', "'"), 'devant le cinéma', 'dans la cour de l’école'.replace('’', "'"), 'au bout de la jetée', 'dans le grenier', "à l'arrêt de bus", 'sous le grand tilleul', 'dans le hall de l’hôtel'.replace('’', "'"), 'au coin de la rue', 'dans la petite chapelle', 'sur le chemin du port', 'au dernier étage', 'devant la mer grise', 'dans la forêt', 'au milieu du pont'];

const R_ODEUR = ['de pain chaud', 'de café', 'de pluie', 'de feu de bois', 'de lavande', 'de mer', 'de vieux livres', 'de tabac froid', 'de pomme', 'de cannelle', "d'essence", 'de terre mouillée', 'de chocolat', 'de jasmin', 'de poussière', 'de sel'];

const R_BRUIT = ['un chien aboyait', 'une cloche sonna', 'un train siffla', "quelqu'un riait", 'la radio grésillait', 'une porte claqua', 'le vent sifflait', 'un moteur toussa', 'des enfants criaient', 'une sirène hurla', 'la pluie tambourinait', 'un oiseau chantait', 'une fenêtre grinça', 'un violon jouait', 'la mer grondait', 'un téléphone vibra'];

const R_CIEL = ['Le ciel était gris', 'La nuit tombait', 'Le soleil se couchait', 'Une pluie fine tombait', 'Le brouillard montait', 'Il faisait un froid sec', 'La lune éclairait les toits', 'Le vent se levait', "L'aube pointait", 'Les nuages filaient', 'Il neigeait doucement', 'La chaleur écrasait la ville', 'Un orage menaçait', "Les réverbères s'allumaient", 'Le jour déclinait', 'Une brume légère flottait'];

const R_OBJET = ['une vieille lettre', 'une clé rouillée', 'une photo jaunie', 'un carnet noir', 'une boîte en fer', 'un ticket de train', 'une bague', 'un livre corné', 'une carte postale', 'un parapluie rouge', 'une montre arrêtée', 'un foulard bleu', 'une enveloppe scellée', "un dessin d'enfant", 'une plume', 'un coquillage', 'un petit paquet', 'une lampe de poche', 'un trousseau de clés', 'une boussole', 'un disque rayé', 'une tasse ébréchée', 'un journal plié', 'une écharpe grise', 'un médaillon', 'une partition', 'une valise usée', 'un bouquet fané', 'une bougie', 'un plan de la ville', 'un billet froissé', 'une pièce ancienne'];

const R_EMOTION = ['une joie étrange', 'un vague malaise', 'une immense fatigue', 'une pointe de nostalgie', 'une colère sourde', 'un espoir fragile', 'une peur sourde', 'un calme inattendu', 'une profonde tristesse', 'un soulagement', 'une curiosité brûlante', 'un frisson', 'une douce mélancolie', 'une impatience', 'un étrange vertige', 'une tendresse soudaine'];

const R_SOUVENIR = ['aux étés chez sa grand-mère', 'à la dernière lettre de son père', 'au rire de sa sœur', 'à la maison au bord de la mer', 'à leur première rencontre', "aux promesses d'autrefois", "à la nuit de l'incendie", 'au vieux professeur de piano', 'aux dimanches au marché', 'à la chanson de sa mère', 'au jour du départ', "aux longues soirées d'hiver", 'à la voix de son frère', 'au premier hiver en ville', 'au jardin de son enfance', 'aux mots jamais dits'];

const R_PERSO = ['le vieil horloger', 'la libraire', 'un inconnu', 'sa voisine', 'le facteur', 'une femme en manteau rouge', 'son ancien ami', 'le patron du café', 'un enfant', 'la fleuriste', 'un homme pressé', 'sa cousine', 'le chauffeur de taxi', 'une vieille dame', 'le gardien', 'un musicien de rue'];

const R_ACTION = ['partir sans attendre', 'rebrousser chemin', "suivre la rue jusqu'au bout", 'frapper à la porte', 'prendre le dernier train', 'relire la lettre', 'composer le numéro', 'traverser la place', 'descendre vers le port', 'garder le secret', 'fermer les yeux', "compter jusqu'à dix", 'monter au grenier', 'tout recommencer', "suivre l'inconnu", 'brûler la lettre'];

const R_DIALOGUE = ['Tu es en retard', 'Je savais que tu viendrais', 'Il est trop tard maintenant', 'Ne te retourne pas', 'On se connaît, non', 'Tout va bien se passer', "Tu l'as trouvée", "Ce n'est pas ce que tu crois", 'Il faut partir ce soir', 'Je ne pensais plus te revoir', 'Personne ne doit savoir', 'Tu as changé', 'Regarde, il neige', 'Écoute', 'Tu te souviens de cet été', 'Je ne reviendrai pas', "C'est ici que tout a commencé", 'Garde-la, elle est à toi', "On n'a plus le temps", 'Promets-moi', "Qui t'a donné ça", 'Il ressemblait à ton père', 'La porte était ouverte', 'Tu trembles', 'Reste encore un peu', "Je n'ai rien dit", 'Tout le monde te cherche', "Laisse-moi t'expliquer", 'Il pleut depuis des jours', 'Tu entends', 'Demain, peut-être', 'Ça ne change rien'];

const R_DIT = (g: G) => ['murmura', 'dit', 'souffla', 'lança', 'répondit', 'chuchota', 'ajouta', 'articula'].map((v) => `${v}${/a$/.test(v) ? '-t' : ''}-${g === 'f' ? 'elle' : 'il'}`);

const R_DUREE = ['des années', 'dix ans', "l'été dernier", 'leur dispute', 'le mariage de sa sœur', 'la rentrée', 'trois hivers', 'la mort de son père', 'le lycée', 'une éternité', 'le printemps', 'des mois', 'le déménagement', 'la fête du village', 'Noël', 'leur voyage à Rome'];
const R_DELAI = ['une heure', 'dix minutes', 'vingt minutes', "un quart d'heure", 'cinq minutes', 'une demi-heure', 'deux heures', 'quelques minutes'];
const R_HEURE = ['minuit', 'une heure du matin', 'deux heures', 'trois heures', 'quatre heures', 'cinq heures', 'six heures', 'sept heures', 'huit heures', 'neuf heures', 'dix heures', 'onze heures', 'midi', 'presque minuit', 'à peine six heures', 'déjà dix heures'];
const R_FIN = ['.'];
const R_PERSOC = cap(R_PERSO);

/** Sujets variés pour les phrases qui commencent par le personnage (+3 bits, et moins répétitif). */
const R_SUJET = (g: G) => (g === 'f' ? ['Elle ', 'Puis elle ', 'Alors elle ', 'Soudain, elle ', 'Plus tard, elle ', 'Ensuite elle ', 'Un instant, elle ', 'Et elle '] : ['Il ', 'Puis il ', 'Alors il ', 'Soudain, il ', 'Plus tard, il ', 'Ensuite il ', 'Un instant, il ', 'Et il ']);
const E_SUBJ = (g: G) => (g === 'f' ? ['She ', 'Then she ', 'Suddenly she ', 'Later she ', 'So she ', 'For a moment she ', 'And she ', 'At last she '] : ['He ', 'Then he ', 'Suddenly he ', 'Later he ', 'So he ', 'For a moment he ', 'And he ', 'At last he ']);

/** « {Il} verbe… » → [sujet varié, « verbe… »]. */
function varySubject(subjects: readonly string[], lead: string, tpl: readonly Part[]): readonly Part[] {
  const first = tpl[0];
  // Pas pour le plus-que-parfait (« Soudain, il n'avait pas revu… » sonne faux).
  if (typeof first !== 'string' || !first.startsWith(lead) || /\b(avait|had)\b/.test(first)) return tpl;
  return [subjects, first.slice(lead.length), ...tpl.slice(1)];
}

function romanFr(g: G): { intro: Grammar; body: Grammar } {
  const NAME = g === 'f' ? R_PRENOM_F : R_PRENOM_M;
  const intro: Grammar = [
    [NAME, ' arriva à ', R_VILLE, ' ', R_MOMENT, R_FIN],
    ['Ce soir-là, ', NAME, ' marchait ', R_LIEU, ' sans savoir où aller', R_FIN],
    ['Le jour où tout a commencé, ', NAME, ' se trouvait ', R_LIEU, ', à ', R_VILLE, R_FIN],
    ['Personne à ', R_VILLE, ' ne connaissait vraiment ', NAME, R_FIN],
  ].map((t) => gender(g, t));
  const body: Grammar = [
    ["{Il} s'arrêta ", R_LIEU, ', le cœur battant', R_FIN],
    ["Une odeur ", R_ODEUR, " flottait dans l'air", R_FIN],
    ['Au loin, ', R_BRUIT, R_FIN],
    [R_CIEL, ' et ', R_BRUIT, R_FIN],
    ['{Il} repensa ', R_SOUVENIR, R_FIN],
    ['Dans sa poche, {il} serrait ', R_OBJET, R_FIN],
    [R_PERSOC, " l'attendait ", R_LIEU, R_FIN],
    ['{Il} ressentit ', R_EMOTION, R_FIN],
    ['— ', R_DIALOGUE, ', ', R_DIT(g), R_FIN],
    ['{Il} décida de ', R_ACTION, R_FIN],
    ["C'est alors que ", R_PERSO, ' lui tendit ', R_OBJET, R_FIN],
    ["{Il} n'avait pas revu ", R_NOMS, ' depuis ', R_DUREE, R_FIN],
    ['Le train pour ', R_VILLE, ' partait dans ', R_DELAI, R_FIN],
    ['{Il} poussa la porte et découvrit ', R_OBJET, ' sur la table', R_FIN],
    ["Personne ne savait ce qu'avait caché ", R_NOMS, ' ', R_LIEU, R_FIN],
    [R_PERSOC, ' sourit sans rien dire', R_FIN],
    ['{Il} marcha longtemps, porté{e} par ', R_EMOTION, R_FIN],
    ['Quelque part, ', R_BRUIT, ' et {il} sursauta', R_FIN],
    ['Il était ', R_HEURE, ' quand ', R_PERSO, ' frappa à la porte', R_FIN],
    ['{Il} rangea ', R_OBJET, ' dans un tiroir', R_FIN],
    ['Le lendemain, {il} retourna ', R_LIEU, R_FIN],
    ['{Il} avait toujours gardé ', R_OBJET, ', en souvenir ', R_DE_NOMS, R_FIN],
    [R_CIEL, ' sur ', R_VILLE, R_FIN],
    ['— ', R_DIALOGUE, ', répéta ', R_PERSO, R_FIN],
  ].map((t) => gender(g, varySubject(R_SUJET(g), '{Il} ', t)));
  return { intro, body };
}

export const ROMAN_FR: Story = [romanFr('f'), romanFr('m')];

/* Roman, version anglaise */

const E_NAME_F = ['Claire', 'Alice', 'Grace', 'Rose', 'Iris', 'Nora', 'Ellen', 'Maud', 'Edith', 'June', 'Hazel', 'Ivy', 'Clara', 'Lena', 'Ruth', 'Esther', 'Mabel', 'Agnes', 'Vera', 'Celia', 'Freya', 'Lydia', 'Mira', 'Tess', 'Willa', 'Beatrice', 'Harriet', 'Josephine', 'Lucia', 'Martha', 'Stella', 'Violet'];
const E_NAME_M = ['Thomas', 'Arthur', 'Henry', 'Samuel', 'Felix', 'Edward', 'Oliver', 'Jonah', 'Elliot', 'Simon', 'Hugo', 'Isaac', 'Leo', 'Owen', 'Walter', 'Albert', 'Frank', 'Gideon', 'Harold', 'Jasper', 'Miles', 'Rupert', 'Silas', 'Theo', 'Victor', 'Ambrose', 'Bernard', 'Calvin', 'Duncan', 'Emmett', 'Lionel', 'Rowan'];
const E_OTHERS = ['Doris', 'Mavis', 'Edna', 'Hilda', 'Muriel', 'Phyllis', 'Sylvia', 'Joan', 'Peggy', 'Brenda', 'Irene', 'Marjorie', 'Winifred', 'Nancy', 'Pauline', 'Gwen', 'Arnold', 'Cyril', 'Dennis', 'Gordon', 'Herbert', 'Leonard', 'Norman', 'Percy', 'Reginald', 'Stanley', 'Wilfred', 'Clifford', 'Douglas', 'Kenneth', 'Ronald', 'Vernon'];
const E_FULL = E_OTHERS.map((n, i) => `${n} ${i % 2 ? 'Ward' : 'Hale'}`);
const E_CITY = ['Lisbon', 'Prague', 'Venice', 'Dublin', 'Edinburgh', 'Bruges', 'Trieste', 'Galway', 'Bath', 'York', 'Boston', 'Quebec', 'Montreal', 'Vienna', 'Krakow', 'Seville', 'Porto', 'Naples', 'Oslo', 'Bergen', 'Marseille', 'Lyon', 'Geneva', 'Hamburg', 'Riga', 'Tallinn', 'Brighton', 'Whitby', 'Cork', 'Halifax', 'Savannah', 'Tangier'];
const E_MOMENT = ['one November morning', 'on a rainy evening', 'at the start of summer', 'on a winter Sunday', 'just as night fell', 'on an ordinary Monday', 'on the last train', 'in the middle of a snowstorm', 'on a windy day', 'at the end of August', 'on a foggy afternoon', 'at first light', 'on Christmas Eve', 'during a thunderstorm', 'on a market day', 'on the first day of spring'];
const E_PLACE = ['in the old station', 'on the empty platform', 'by the canal', 'outside the closed bakery', 'in the overgrown garden', 'under the arcades', 'near the lighthouse', 'in the corner bookshop', 'at the top of the hill', 'by the park gates', 'in the dark corridor', 'on the stone bridge', 'outside the cafe', 'in the kitchen of the old house', 'at the back of the covered market', 'by the fountain', 'in the waiting room', 'in the church square', 'outside the cinema', 'in the school yard', 'at the end of the pier', 'in the attic', 'at the bus stop', 'under the great lime tree', 'in the hotel lobby', 'on the street corner', 'in the little chapel', 'on the road to the harbour', 'on the top floor', 'facing the grey sea', 'in the woods', 'in the middle of the bridge'];
const E_SMELL = ['warm bread', 'coffee', 'rain', 'woodsmoke', 'lavender', 'the sea', 'old books', 'stale tobacco', 'apples', 'cinnamon', 'petrol', 'wet earth', 'chocolate', 'jasmine', 'dust', 'salt'];
const E_SOUND = ['a dog barked', 'a bell rang', 'a train whistled', 'someone laughed', 'the radio crackled', 'a door slammed', 'the wind howled', 'an engine coughed', 'children shouted', 'a siren wailed', 'the rain drummed', 'a bird sang', 'a window creaked', 'a violin played', 'the sea roared', 'a phone buzzed'];
const E_SKY = ['The sky was grey', 'Night was falling', 'The sun was setting', 'A fine rain was falling', 'The fog was rising', 'It was bitterly cold', 'The moon lit the rooftops', 'The wind was picking up', 'Dawn was breaking', 'Clouds raced overhead', 'It was snowing softly', 'The heat pressed on the town', 'A storm was coming', 'The streetlights flickered on', 'The day was fading', 'A light mist hung in the air'];
const E_THING = ['an old letter', 'a rusty key', 'a faded photograph', 'a black notebook', 'a tin box', 'a train ticket', 'a ring', 'a dog-eared book', 'a postcard', 'a red umbrella', 'a stopped watch', 'a blue scarf', 'a sealed envelope', "a child's drawing", 'a feather', 'a seashell', 'a small parcel', 'a torch', 'a bunch of keys', 'a compass', 'a scratched record', 'a chipped cup', 'a folded newspaper', 'a grey scarf', 'a locket', 'a sheet of music', 'a battered suitcase', 'a wilted bouquet', 'a candle', 'a map of the town', 'a crumpled note', 'an old coin'];
const E_FEELING = ['a strange joy', 'a vague unease', 'an immense tiredness', 'a pang of nostalgia', 'a quiet anger', 'a fragile hope', 'a dull fear', 'an unexpected calm', 'a deep sadness', 'a wave of relief', 'a burning curiosity', 'a shiver', 'a gentle melancholy', 'a restless impatience', 'a strange dizziness', 'a sudden tenderness'];
const E_MEMORY = ['the summers at the seaside', 'the last letter from home', 'the sound of laughter in the hallway', 'the house by the sea', 'the day they first met', 'the promises of long ago', 'the night of the fire', 'the old piano teacher', 'the Sunday markets', 'an old lullaby', 'the day of the departure', 'the long winter evenings', 'a familiar voice', 'the first winter in the city', 'the garden of childhood', 'the words never spoken'];
const E_CHAR = ['the old clockmaker', 'the bookseller', 'a stranger', 'the neighbour', 'the postman', 'a woman in a red coat', 'an old friend', 'the cafe owner', 'a child', 'the florist', 'a man in a hurry', 'a cousin', 'the taxi driver', 'an old lady', 'the caretaker', 'a street musician'];
const E_ACT = ['leave without waiting', 'turn back', 'follow the street to the end', 'knock on the door', 'catch the last train', 'read the letter again', 'dial the number', 'cross the square', 'walk down to the harbour', 'keep the secret', 'close the door behind', 'count to ten', 'climb up to the attic', 'start all over again', 'follow the stranger', 'burn the letter'];
const E_LINE = ["You're late", 'I knew you would come', "It's too late now", "Don't look back", 'Do we know each other', "It's going to be fine", 'You found it', "It's not what you think", 'We have to leave tonight', 'I never thought I would see you again', 'No one must know', "You've changed", "Look, it's snowing", 'Listen', 'Do you remember that summer', "I won't come back", 'This is where it all began', "Keep it, it's yours", "There's no time left", 'Promise me', 'Who gave you that', 'He looked just like your father', 'The door was open', "You're shaking", 'Stay a little longer', "I didn't say anything", 'Everyone is looking for you', 'Let me explain', "It's been raining for days", 'Can you hear that', 'Tomorrow, maybe', "That doesn't change anything"];
const E_SAID = (g: G) => ['whispered', 'said', 'breathed', 'called out', 'replied', 'murmured', 'added', 'insisted'].map((v) => `${g === 'f' ? 'she' : 'he'} ${v}`);
const E_SINCE = ['the old days', 'their school days', 'last summer', 'their argument', "her sister's wedding", 'the autumn', 'that long winter', 'the funeral', 'school', 'that winter', 'the spring', 'the harvest', 'the move', 'the village fair', 'Christmas', 'their trip to Rome'];
const E_WAIT = ['an hour', 'ten minutes', 'twenty minutes', 'a quarter of an hour', 'five minutes', 'half an hour', 'two hours', 'a few minutes'];
const E_HOUR = ['midnight', 'one in the morning', 'two o\'clock', 'three o\'clock', 'four o\'clock', 'five o\'clock', 'six o\'clock', 'seven o\'clock', 'eight o\'clock', 'nine o\'clock', 'ten o\'clock', 'eleven o\'clock', 'noon', 'nearly midnight', 'barely six', 'already ten'];
const E_CHARC = cap(E_CHAR);

function romanEn(g: G): { intro: Grammar; body: Grammar } {
  const NAME = g === 'f' ? E_NAME_F : E_NAME_M;
  const P = g === 'f' ? 'She' : 'He';
  const p = g === 'f' ? 'she' : 'he';
  const o = g === 'f' ? 'her' : 'him';
  const pos = g === 'f' ? 'her' : 'his';
  const intro: Grammar = [
    [NAME, ' arrived in ', E_CITY, ' ', E_MOMENT, R_FIN],
    ['That evening, ', NAME, ' was walking ', E_PLACE, ' with nowhere to go', R_FIN],
    ['On the day it all began, ', NAME, ' was ', E_PLACE, ' in ', E_CITY, R_FIN],
    ['Nobody in ', E_CITY, ' really knew ', NAME, R_FIN],
  ];
  const body: Grammar = [
    [`${P} stopped `, E_PLACE, `, ${pos} heart pounding`, R_FIN],
    ['The air smelled of ', E_SMELL, R_FIN],
    ['In the distance, ', E_SOUND, R_FIN],
    [E_SKY, ' and ', E_SOUND, R_FIN],
    [`${P} thought of `, E_MEMORY, R_FIN],
    [`In ${pos} pocket, ${p} held `, E_THING, R_FIN],
    [E_CHARC, ` was waiting for ${o} `, E_PLACE, R_FIN],
    [`${P} felt `, E_FEELING, R_FIN],
    ['"', E_LINE, '," ', E_SAID(g), R_FIN],
    [`${P} decided to `, E_ACT, R_FIN],
    ['It was then that ', E_CHAR, ` handed ${o} `, E_THING, R_FIN],
    [`${P} had not seen `, E_FULL, ' since ', E_SINCE, R_FIN],
    ['The train to ', E_CITY, ' was leaving in ', E_WAIT, R_FIN],
    [`${P} pushed the door open and found `, E_THING, ' on the table', R_FIN],
    ['No one knew what ', E_FULL, ' had hidden ', E_PLACE, R_FIN],
    [E_CHARC, ' smiled without a word', R_FIN],
    [`${P} walked for a long time, carried by `, E_FEELING, R_FIN],
    ['Somewhere, ', E_SOUND, ` and ${p} jumped`, R_FIN],
    ['It was ', E_HOUR, ' when ', E_CHAR, ' knocked at the door', R_FIN],
    [`${P} put `, E_THING, ' away in a drawer', R_FIN],
    [`The next day, ${p} went back `, E_PLACE, R_FIN],
    [`${P} had always kept `, E_THING, ', in memory of ', E_FULL, R_FIN],
    [E_SKY, ' over ', E_CITY, R_FIN],
    ['"', E_LINE, '," repeated ', E_CHAR, R_FIN],
  ].map((t) => varySubject(E_SUBJ(g), `${P} `, t));
  return { intro, body };
}

export const ROMAN_EN: Story = [romanEn('f'), romanEn('m')];
