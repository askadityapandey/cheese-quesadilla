import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,copyFileSync,createReadStream,createWriteStream,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
const revision='5359861c739e955e79d9a303bcbc70fb988958b1',sha256='60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe';
const url=`https://huggingface.co/ggerganov/whisper.cpp/resolve/${revision}/ggml-base.bin`;
const cache=join(process.env.LOCALAPPDATA||tmpdir(),'cheese-quesadilla-models'),file=join(cache,'ggml-base.bin');mkdirSync(cache,{recursive:true});
async function hash(path:string):Promise<string>{const h=createHash('sha256');for await(const chunk of createReadStream(path))h.update(chunk);return h.digest('hex');}
if(!existsSync(file)||await hash(file)!==sha256){
  const response=await fetch(url);if(!response.ok||!response.body)throw new Error(`Model download failed: ${response.status}`);
  const partial=file+'.partial';await pipeline(Readable.fromWeb(response.body),createWriteStream(partial));
  if(await hash(partial)!==sha256){rmSync(partial);throw new Error('Caption model checksum mismatch');}renameSync(partial,file);
}
mkdirSync('dist/models',{recursive:true});if(!existsSync('dist/models/ggml-base.bin')||await hash('dist/models/ggml-base.bin')!==sha256)copyFileSync(file,'dist/models/ggml-base.bin');
writeFileSync('dist/models/model.json',JSON.stringify({name:'Whisper base multilingual',url,revision,sha256},null,2)+'\n');
console.log('Verified and bundled the local multilingual caption model.');
