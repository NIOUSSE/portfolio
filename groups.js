// Sort the elements of a building into what the visitor can show or hide, from their fact sheets.
export const groups = {
  structure: "Structure",
  shell: "Façades et toits",
  inside: "Intérieur",
  networks: "Réseaux",
  outside: "Terrain et plantes",
};

const categories = {
  structure: /^(Fondations|Poteaux porteurs|Ossature|Escalier|Sols)/,
  inside: /^(Portes|Plafonds|Garde-corps|Mobilier|Equipement spécialisé)/,
  networks:
    /^(Accessoire de gaine|Appareils sanitaires|Bouche d'aération|Canalisation|Dispositifs d'alarme|Equipement de génie climatique|Gaine|Installations électriques|Isolations des gaines|Luminaires|Raccords|Tableaux)/,
  outside: /^(Environnement|Plantes|Site|Solide topographique)/,
};

// Walls, planted floors and generic models: only the names given in Revit tell what they are.
const names = {
  outside: /^VRD - |^PAY - |Parvis|Abri (à|des) vélos|Bordure de béton|Portail/,
  networks: /^CVC - |Sèche-mains/,
  inside: /^(CLO|DOU|GC|STO) - |- Garde-corps|- Passage|Habillage, (cloisons|bouts|petits)/,
  structure:
    /^(BET|CHA|ESC) - |^(INT|EXT) - .*(BA \d|béton|bois|parpaing)|- (Nervure droite|Queue de chevron|Escalier|Passerelle|Deux marches)/i,
};

const find = (rules, text) => Object.keys(rules).find((group) => rules[group].test(text));

function read(row, texts) {
  const facts = {};
  for (let i = 0; i < row.length; i += 2) facts[texts[row[i]]] = texts[row[i + 1]];
  return facts;
}

/** The Revit category of one element: `row` is its line in info.json, `texts` the words it points to. */
export const categoryOf = (row, texts) => read(row, texts).Catégorie ?? "";

/** The group of one element. */
export function groupOf(row, texts) {
  const facts = read(row, texts);
  const { Nom: name = "", Type: type = "", Catégorie: category = "" } = facts;
  // A wall or a floor is named by its type, a generic model by its family.
  const label = /^(Murs|Sols)$/.test(category) ? type : name;
  if (category === "Murs" && facts.Structure === "Porteur") return "structure";
  return find(names, label) ?? find(categories, category) ?? "shell";
}
