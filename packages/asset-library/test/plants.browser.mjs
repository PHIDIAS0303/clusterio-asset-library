import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import test from "node:test";
import {plantPicture, renderPlant} from "@solarcloud7/clusterio-asset-library/natural";
import {age, plant, plantGrid, plantPixels} from "../../../test/fixtures/plant.mjs";

const {chromium} = createRequire(new URL("../../plugin/package.json", import.meta.url))("playwright");

test("an offline browser renders juvenile and mature cells without a service or Node image library", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.context().setOffline(true);
  await page.route("**/*", async route => {
    const {pathname} = new URL(route.request().url());
    if (!/^\/(natural|images)\/[\w-]+\.js$/.test(pathname)) return route.abort();
    return route.fulfill({body: await readFile(new URL(".." + pathname, import.meta.url)), contentType: "text/javascript",
      headers: {"Access-Control-Allow-Origin": "*"}});
  });
  const p = plant(), states = [age(50), {...age(0), treeColorIndex: 2}, age(null)];
  const pixels = plantPixels();
  const actual = await page.evaluate(async ({p, states, bytes}) => {
    const {plantPicture, renderPlant} = await import("https://offline.invalid/natural/index.js");
    // A caller can keep its texture cache in a same-origin frame.
    const frame = document.body.appendChild(document.createElement("iframe"));
    const canvas = new frame.contentWindow.OffscreenCanvas(1, 8).getContext("2d");
    const sheet = canvas.createImageData(1, 8);
    sheet.data.set(bytes);
    canvas.putImageData(sheet, 0, 0);
    const read = ({region: {left, top, width, height}}) => canvas.getImageData(left, top, width, height).data;
    if (sheet.data instanceof Uint8ClampedArray) throw new Error("Expected a cross-frame pixel buffer");
    return Promise.all(states.map(async state => {
      const {complete, gaps, layers} = await renderPlant(plantPicture(p, state), read);
      return {complete, gaps, layers: layers.map(l => ({...l, rgba: [...l.rgba]}))};
    }));
  }, {p, states, bytes: [...pixels]});
  for (const [i, state] of states.entries()) {
    const read = ({region: {top}}) => pixels.subarray(top * 4, top * 4 + 4);
    const {complete, gaps, layers} = await renderPlant(plantPicture(p, state), read);
    assert.deepEqual(actual[i], {complete, gaps, layers: layers.map(l => ({...l, rgba: [...l.rgba]}))});
  }

  const {prototype, width, height, data} = plantGrid("__paint__/grid.png");
  const observations = [100, 76, 50, 37, 1, 0].map(t => ({...age(t, 2), treeColorIndex: 2, treeGrayStageIndex: 7}));
  observations.push({...age(37, 2), treeColorIndex: 3, treeGrayStageIndex: 15});
  const rendered = await page.evaluate(async ({prototype, width, height, bytes, observations}) => {
    const {plantPicture, renderPlant} = await import("https://offline.invalid/natural/index.js");
    const image = new globalThis.ImageData(new Uint8ClampedArray(bytes), width, height);
    const sources = {getTexture: () => ({width, height, toRGBA: () => image.data})};
    return Promise.all(observations.map(async state => {
      const {complete, gaps, layers} = await renderPlant(plantPicture(prototype, state), sources);
      return {complete, gaps, layers: layers.map(l => ({...l, rgba: [...l.rgba]}))};
    }));
  }, {prototype, width, height, bytes: [...data], observations});
  for (const [i, state] of observations.entries()) {
    const sources = {getTexture: () => ({width, height, toRGBA: () => data})};
    const {complete, gaps, layers} = await renderPlant(plantPicture(prototype, state), sources);
    assert.ok(complete);
    assert.deepEqual(rendered[i], {complete, gaps, layers: layers.map(l => ({...l, rgba: [...l.rgba]}))});
  }
});
