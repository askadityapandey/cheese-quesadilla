import {spawnSync} from 'node:child_process';
import {copyFileSync,existsSync,mkdirSync,readFileSync,readdirSync,statSync,writeFileSync,createReadStream,linkSync,unlinkSync} from 'node:fs';
import {join,dirname,resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
if(process.platform!=='win32')throw new Error('Build the Windows package on Windows');
const fromIndex=process.argv.indexOf('--source-dir'),sourceDir=resolve(fromIndex>=0?process.argv[fromIndex+1]:'dist');
const root=resolve('dist/cheese-quesadilla-windows-x64');mkdirSync(root,{recursive:true});
function copy(source:string,target:string){mkdirSync(dirname(target),{recursive:true});copyFileSync(source,target);}
const located=spawnSync('where.exe',['ffmpeg'],{encoding:'utf8',windowsHide:true});if(located.status)throw new Error('FFmpeg not found');
const bin=dirname(located.stdout.trim().split(/\r?\n/)[0]);
async function linkMedia(source:string,target:string){mkdirSync(dirname(target),{recursive:true});if(existsSync(target)){if(await hash(source)===await hash(target))return;unlinkSync(target);}try{linkSync(source,target);}catch{copy(source,target);}}
for(const file of ['ffmpeg.exe','ffprobe.exe','ffplay.exe']){await linkMedia(join(bin,file),join(root,'media-tools',file));await linkMedia(join(bin,file),resolve('dist/media-tools',file));}
for(const file of ['cheese-quesadilla.exe','splice-engine.exe','kino.exe','KINO-LICENSE.txt','KINO-FONT-LICENSE.txt'])copy(join(sourceDir,file),join(root,file));
copy('desktop/assets/app.ico',join(root,'app.ico'));
for(const file of ['ggml-base.bin','model.json'])copy(join('dist/models',file),join(root,'models',file));
for(const file of ['Install.ps1','Install.cmd','Uninstall.ps1'])copy(join('tools/windows',file),join(root,file));
copy(join(dirname(bin),'LICENSE'),join(root,'licenses','FFmpeg-LICENSE.txt'));copy(join(dirname(bin),'README.txt'),join(root,'licenses','FFmpeg-BUILD.txt'));
const response=await fetch('https://raw.githubusercontent.com/openai/whisper/main/LICENSE');if(!response.ok)throw new Error('Could not retrieve Whisper license');const license=await response.text();if(!license.includes('MIT License'))throw new Error('Unexpected model license');writeFileSync(join(root,'models','LICENSE.txt'),license);
writeFileSync(join(root,'README.txt'),`CHEESE QUESADILLA\n\nDouble-click cheese-quesadilla.exe, or Install.cmd for a per-user installation\nand Start Menu shortcut. No Node, Rust, admin access or PATH setup is required.\nKeep the EXEs, media-tools and models folders together. Windows 10/11 x64 and\na graphics driver supporting Vulkan or Direct3D 12 are required.\n\nProjects, recent files and recovery drafts live outside this installation.\nProxy/render caches use the Windows temporary directory by default.\nPreview opens before full proxy generation; optimization continues in the background.\nAutomatic captions use the bundled multilingual Whisper base model locally.\nThe first caption pass loads the model; corrections remain editable.\n\nDrag the dividers beside Preview and above Timeline to resize the workspace.\nThe Layout button offers saved layouts and panel visibility controls.\nExport opens Video, Audio and Advanced settings before choosing a file.\nMP4, MOV, MKV and WebM with compatible H.264, HEVC or VP9 are supported.\nSelect a video, image or text layer and choose Animate layer in the Inspector.\nPick entrance/exit presets, then Apply & play. Speed ramps, masks/chroma key,\nand music ducking are also in the Inspector. Record voiceover lists microphones;\ncapture starts only when Record microphone is clicked. The status bar has Stop.\nRecordings are durable WAV media under the app settings recordings directory.\n\nSource: https://github.com/askpext/cheese-quesadilla\nKino: https://github.com/askpext/kino (MIT; local modifications in vendor/kino)\nFFmpeg: https://www.gyan.dev/ffmpeg/builds/ (GPLv3 static full build)\nExact FFmpeg source revision and build configuration: licenses/FFmpeg-BUILD.txt\nFFmpeg source: https://github.com/FFmpeg/FFmpeg/tree/38b88335f9\nBundled codecs retain their upstream licenses; see FFmpeg license/build files.\nWhisper model source, pinned revision and checksum: models/model.json\nWhisper model license: models/LICENSE.txt\nKino font license: KINO-FONT-LICENSE.txt\n`);
async function hash(path:string){const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex');}
const files:{path:string;bytes:number;sha256:string}[]=[];
async function walk(dir:string){for(const name of readdirSync(dir)){const path=join(dir,name),stat=statSync(path);if(stat.isDirectory())await walk(path);else if(name!=='manifest.json')files.push({path:relative(root,path).replaceAll('\\','/'),bytes:stat.size,sha256:await hash(path)});}}
await walk(root);writeFileSync(join(root,'manifest.json'),JSON.stringify({app:'Cheese Quesadilla',version:'0.2.0',files},null,2)+'\n');
if(process.argv.includes('--no-zip')){console.log(`Staged ${files.length} verified package files`);process.exit(0);}
const archive=resolve('dist/cheese-quesadilla-windows-x64.zip');
// The only deleted artifact is this exact generated archive, never a directory.
const ps=String.raw`$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
if(Test-Path -LiteralPath $args[1]){Remove-Item -LiteralPath $args[1]}
$archive=[IO.Compression.ZipFile]::Open($args[1],[IO.Compression.ZipArchiveMode]::Create)
try {
  foreach($file in [IO.Directory]::EnumerateFiles($args[0],'*',[IO.SearchOption]::AllDirectories)) {
    $entryName=[IO.Path]::GetFileName($args[0])+'/'+$file.Substring($args[0].Length).TrimStart('\').Replace('\','/')
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$file,$entryName,[IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally {$archive.Dispose()}`;
const script=resolve('dist/package-archive.ps1');writeFileSync(script,ps);const zip=spawnSync('powershell.exe',['-NoProfile','-File',script,root,archive],{stdio:'inherit',windowsHide:true});if(zip.status)throw new Error('Archive creation failed');console.log(`Packaged ${files.length} verified files: ${archive}`);
