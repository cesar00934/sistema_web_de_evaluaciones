import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";

const bundle=await build({stdin:{contents:`import React from "react";import {createRoot} from "react-dom/client";import {ResultsAnalytics} from "./src/components/results-analytics";const root=createRoot(document.querySelector("#root"));window.showDashboard=(s)=>root.render(<ResultsAnalytics summary={s} threshold={55} onThreshold={()=>{}}/>);`,resolveDir:process.cwd(),loader:"tsx"},jsx:"automatic",bundle:true,write:false,define:{"process.env.NODE_ENV":'"production"'}});
const empty={total:0,pending:0,passed:0,students:0,exams:0,average:null,courses:[],groups:[],trend:[],distribution:{},dimensions:[],heat:[]};
const point={name:"Matemática",value:70,n:3};
const example={...empty,total:4,pending:1,passed:2,students:3,exams:2,average:70,courses:[point],groups:[{...point,name:"1",section:"A"}],trend:[{...point,name:"2026-10"},{...point,name:"2026-11"}],distribution:{4:1,8:2},dimensions:[{...point,kind:"topic",name:"Fracciones"}]};
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH??"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true});
try{
 await mkdir("artifacts/ui",{recursive:true});
 for(const width of [1920,1440,1366,768,390]){
  const page=await browser.newPage({viewport:{width,height:width===1920?1080:900}});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.setContent('<meta name="viewport" content="width=device-width"><main id="root"></main>');
  await page.addStyleTag({path:"src/app/globals.css"});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  for(const sample of [empty,{...empty,total:1,pending:1}, {...example,total:3,pending:0}, example]){
    await page.evaluate(s=>window.showDashboard(s),sample);
    await page.getByRole("heading",{name:"Rendimiento académico"}).waitFor();
    if(sample.average===null)await page.getByText("Sin datos suficientes con estos filtros.").first().waitFor();
    else await page.locator(".recharts-surface").first().waitFor();
  }
  await page.screenshot({path:"artifacts/ui/dashboard-"+width+".png",fullPage:true,animations:"disabled"});
  await page.getByRole("button",{name:"Análisis académico",exact:true}).click();
  await page.getByRole("heading",{name:"Grados y secciones"}).waitFor();
  assert.equal(await page.evaluate(()=>document.body.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);
  await page.close();console.log("Panel verificado a "+width+" px");
 }
}finally{await browser.close();}

