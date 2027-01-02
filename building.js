// Fill the page of the building named in the address (batiment.html?b=arc), then start its 3D.
import { buildings } from "./buildings.js";

const $ = (id) => document.getElementById(id);
const wanted = new URLSearchParams(location.search).get("b");
const rank = buildings.findIndex(({ id }) => id === wanted);

const isPicture = ([, , weight]) => !weight.startsWith("PDF");

/** A preview that opens the whole file: a PDF in its own tab, a picture over the page. */
function preview(folder, item, large) {
  const [file, label, weight] = item;
  const path = `${folder}/plans/${file}`;
  if (!isPicture(item)) {
    return `<li><a href="${path}.pdf" target="_blank"><img src="${path}.jpg" alt="" loading="lazy"><b>${label}</b><small>${weight}</small></a></li>`;
  }
  return `<li><a href="${path}-grande.jpg"><span><img src="${path}${large ? "-grande" : ""}.jpg" alt="" loading="lazy"></span><b>${label}</b><small>${weight}</small></a></li>`;
}

function gallery(folder, { title, text, items }) {
  const section = document.createElement("section");
  section.id = title.toLowerCase();
  const count = items.length;
  // The first picture is shown in large, and the last one may be.
  const previews = items.map((item, i) => preview(folder, item, i === 0 || i === count - 1)).join("");
  section.innerHTML = `<h2>${title}</h2><p>${text}</p><ul class="gallery ${isPicture(items[0]) ? "mosaic" : ""}">${previews}</ul>`;
  const holes = (columns) => (columns - (count % columns)) % columns;
  const { style } = section.querySelector("ul");
  // Drawings: the number of columns that best fills the last row.
  style.setProperty("--columns", [4, 5, 3].sort((a, b) => holes(a) - holes(b))[0]);
  // Pictures, in threes, the first one taking four places: the last one fills what is left of its row.
  style.setProperty("--last", 1 + holes(3));
  return section;
}

function fill({ id, name, tag, line, intro, figures, galleries, rvt, ifc }, folder) {
  document.title = `${name} – Adrien Roland`;
  $("name").innerHTML = name + (tag ? ` <span class="tag">${tag}</span>` : "");
  $("title").textContent = name;
  $("line").innerHTML = line;
  $("poster").src = `${folder}/carte.jpg`;
  $("intro").innerHTML = intro.map((text) => `<p>${text}</p>`).join("");
  $("figures").innerHTML = figures
    .map(([value, label]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`)
    .join("");
  $("fichiers").before(...galleries.map((one) => gallery(folder, one)));
  $("downloads").innerHTML = `
    <li><a href="${folder}/${id}.rvt" download="${name}.rvt"><b>Maquette Revit</b><small>RVT, ${rvt}, pour Revit 2027 ou plus récent</small></a></li>
    <li><a href="${folder}/${id}.ifc.zip" download="${name} - IFC.zip"><b>Maquette IFC</b><small>ZIP, ${ifc}</small></a></li>`;
  $("contents").innerHTML = ["Projet", ...galleries.map(({ title }) => title), "Fichiers"]
    .map((title) => `<a href="#${title.toLowerCase()}">${title}</a>`)
    .join("");
  const next = buildings[(rank + 1) % buildings.length];
  $("next").href = `batiment.html?b=${next.id}`;
  $("next").innerHTML = `
    <img src="batiments/${next.id}/carte.jpg" alt="" loading="lazy">
    <small>Bâtiment suivant</small><b>${next.name}</b><span>${next.line}</span>`;
  $("next").addEventListener("click", () => (document.body.dataset.leaving = ""));
}

/** Pictures open over the page, and follow one another. */
function startLightbox() {
  const box = $("lightbox");
  const links = [...document.querySelectorAll(".mosaic a")];
  let shown = 0;
  const show = (place) => {
    shown = (place + links.length) % links.length;
    box.querySelector("img").src = links[shown].href;
    box.querySelector("p").textContent = links[shown].querySelector("b").textContent;
  };
  links.forEach((link, i) =>
    link.addEventListener("click", (event) => {
      event.preventDefault();
      show(i);
      box.showModal();
    }),
  );
  box.addEventListener("click", ({ target }) => {
    const turn = Number(target.dataset.turn ?? 0);
    if (turn) show(shown + turn);
    else if (target.tagName !== "IMG") box.close();
  });
  box.addEventListener("keydown", ({ key }) => {
    if (key === "ArrowLeft") show(shown - 1);
    if (key === "ArrowRight") show(shown + 1);
  });
}

if (rank < 0) {
  location.replace("./");
} else {
  const building = { cut: 0.5, view: [0.5, 0.55, 1], ...buildings[rank] };
  const folder = `batiments/${building.id}`;
  fill(building, folder);
  startLightbox();
  // Past the opening picture, the bar at the top needs a background.
  new IntersectionObserver(
    ([{ isIntersecting }]) => document.body.toggleAttribute("data-scrolled", !isIntersecting),
    { rootMargin: "-72px 0px 0px" },
  ).observe($("apercu"));
  const { show } = await import("./viewer.js");
  show(building, folder).catch((error) => {
    document.body.dataset.state = "failed";
    $("loader-text").textContent = `La maquette n’a pas pu se charger (${error.message}).`;
    throw error;
  });
}
