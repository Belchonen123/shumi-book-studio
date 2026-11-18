import {readFile} from 'node:fs/promises';
export async function getKey(path){const env=await readFile(path,'utf8').catch(()=> '');const m=env.match(/^\s*OPENAI_API_KEY\s*=\s*(.+?)\s*$/m);return (m?.[1]||process.env.OPENAI_API_KEY||'').replace(/^['"]|['"]$/g,'').trim();}
