import {readFile,writeFile,mkdir,copyFile,readdir} from 'node:fs/promises';
for(const d of ['dist/server','dist/.openai','dist/drizzle']) await mkdir(d,{recursive:true});
let html=await readFile('worker/ui.html','utf8');
for(const [placeholder,file,mime] of [
 ['__PORTRAIT_HYPERION__','comandante-hyperion.webp','image/webp'],
 ['__PORTRAIT_MEFESTO__','comandante-mefesto.webp','image/webp'],
 ['__PORTRAIT_NYX__','comandante-nyx.webp','image/webp'],
 ['__BRAND_LOGO__','birthhub360-logo-horizontal.svg','image/svg+xml'],
 ['__SORA_FONT__','sora-latin.woff2','font/woff2'],
 ['__INTER_FONT__','inter-latin.woff2','font/woff2'],
]){
 if(html.includes(placeholder)){
  const data=(await readFile('worker/assets/'+file)).toString('base64');
  html=html.replaceAll(placeholder,'data:'+mime+';base64,'+data);
 }
}
await writeFile('dist/server/index.js','const HTML='+JSON.stringify(html)+';\n'+await readFile('worker/index.js','utf8'));
await copyFile('.openai/hosting.json','dist/.openai/hosting.json');
for(const file of (await readdir('drizzle')).filter(file=>/^\d+_[\w-]+\.sql$/.test(file)).sort()){
 await copyFile('drizzle/'+file,'dist/drizzle/'+file);
}
