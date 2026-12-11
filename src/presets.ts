import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {settingsDir} from './projects.ts';
import {createProject,validateProject} from './schema.ts';
import {captionAppearance} from './captions.ts';
import type {CaptionAppearance} from './captions.ts';
export interface CaptionPreset {name:string;props:CaptionAppearance}
function appearance(props:CaptionAppearance):CaptionAppearance{
  if(Object.keys(props).some(k=>!['style','position','fontSize','maxWidth','x','y','animation'].includes(k)))throw new Error('Invalid caption preset');
  const p=createProject();p.captions.push({id:'check',startMs:0,endMs:1,text:'Preset',...props});validateProject(p);return captionAppearance(p.captions[0]);
}
export function captionPresets():CaptionPreset[]{
  try{const data=JSON.parse(readFileSync(join(settingsDir(),'caption-presets.json'),'utf8')) as CaptionPreset[];if(!Array.isArray(data))return [];return data.filter(p=>typeof p.name==='string'&&p.name.length>0&&p.name.length<=60).slice(0,30).map(p=>({name:p.name,props:appearance(p.props)}));}catch{return [];}
}
export function saveCaptionPreset(name:string,props:CaptionAppearance):void{
  name=name.trim();if(!name||name.length>60)throw new Error('Preset name must be 1–60 characters');
  const value={name,props:appearance(props)},presets=[value,...captionPresets().filter(p=>p.name.toLowerCase()!==name.toLowerCase())].slice(0,30);
  mkdirSync(settingsDir(),{recursive:true});const file=join(settingsDir(),'caption-presets.json'),temp=file+`.${process.pid}.tmp`;writeFileSync(temp,JSON.stringify(presets,null,2)+'\n');renameSync(temp,file);
}
