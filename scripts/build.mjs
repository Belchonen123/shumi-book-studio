import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {build} from 'esbuild';
await mkdir('.sites-runtime',{recursive:true});await mkdir('dist/server',{recursive:true});await mkdir('dist/.openai',{recursive:true});
const exportBundle=await build({entryPoints:['public/cloud-export.js'],bundle:true,write:false,format:'esm',platform:'browser',minify:true});
const assets={};for(const file of ['index.html','style.css','editor.css','app.js','editor.js','blueprint.html']){assets[file==='index.html'?'/':'/'+file]={type:file.endsWith('.js')?'text/javascript; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8',data:await readFile('public/'+file,'utf8')};}
assets['/cloud-export.js']={type:'text/javascript; charset=utf-8',data:exportBundle.outputFiles[0].text};
assets['/blueprint.pdf']={type:'application/pdf',base64:true,data:(await readFile('public/blueprint.pdf')).toString('base64')};
await writeFile('.sites-runtime/assets.generated.mjs','export const assets = '+JSON.stringify(assets)+';');
await build({entryPoints:['worker/index.mjs'],bundle:true,outfile:'dist/server/index.js',format:'esm',platform:'neutral',target:'es2022',external:['node:crypto','node:buffer'],minify:true});
await copyFile('.openai/hosting.json','dist/.openai/hosting.json');console.log('Built Sites Worker with embedded assets and browser PDF exporter.');
