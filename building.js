// Fill the page of the building named in the address (batiment.html?b=arc), then start its 3D.
import { buildings } from "./buildings.js";

const $ = (id) => document.getElementById(id);
const wanted = new URLSearchParams(location.search).get("b");
const building = buildings.find(({ id }) => id === wanted);

/** A preview that opens the whole file: a PDF, or the same picture in large. */
function preview([file, label, weight]) {
  const path = `${document.body.dataset.building}/plans/${file}`;
  const whole = weight.startsWith("PDF") ? `${path}.pdf` : `${path}-grande.jpg`;
  return `<li><a href="${whole}" target="_blank"><img src="${path}.jpg" alt="" loading="lazy"><b>${label}</b><small>${weight}</small></a></li>`;
}

function gallery({ title, text, items }) {
  const section = document.createElement("section");
  section.innerHTML = `<h2>${title}</h2><p>${text}</p><ul class="gallery">${items.map(preview).join("")}</ul>`;
  return section;
}

function fill({ id, name, tag, cut = 0.5, view = [0.5, 0.55, 1], intro, figures, galleries, rvt, ifc }) {
  const folder = `batiments/${id}`;
  document.body.dataset.building = folder;
  document.body.dataset.cut = cut;
  document.body.dataset.view = view;
  document.title = `${name} – Adrien Roland`;
  $("name").innerHTML = name + (tag ? ` <span class="tag">${tag}</span>` : "");
  $("intro").innerHTML = intro.map((text) => `<p>${text}</p>`).join("");
  $("figures").innerHTML = figures
    .map(([value, label]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`)
    .join("");
  $("files").before(...galleries.map(gallery));
  $("downloads").innerHTML = `
    <li><a href="${folder}/${id}.rvt" download="${name}.rvt"><b>Maquette Revit</b><small>RVT, ${rvt}, pour Revit 2027 ou plus récent</small></a></li>
    <li><a href="${folder}/${id}.ifc.zip" download="${name} - IFC.zip"><b>Maquette IFC</b><small>ZIP, ${ifc}</small></a></li>`;
}

if (building) {
  fill(building);
  await import("./viewer.js");
} else {
  location.replace("./");
}
