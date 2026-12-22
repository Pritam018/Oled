// node render.mjs frames <shard> <shards>  |  node render.mjs mux
import {chromium} from 'playwright';
import {spawn,execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {once} from 'node:events';
const FPS=30,DUR=42,SAMPLES=+(process.env.SAMPLES||6);
const VOICE=process.env.VOICE_ID||'JBFqnCBsd6RMkjVDRZzb';
const LINES=[ // [start seconds, seconds available, text]
[.5,3.6,'This is an OLED screen. No backlight here.'],
[4.3,7.8,'Pull it apart and you find thin layers: a circuit, electrodes, glowing organic material, a polarizer, and glass.'],
[12.4,5.9,'At the bottom, tiny transistors act as switches, setting the current for every pixel.'],
[18.5,7.7,'Electrons flow in from the cathode, holes from the anode. When they meet in the organic layer, they release light.'],
[26.4,4.8,'Different materials glow red, green and blue, mixing into millions of colours.'],
[31.4,4.6,'For black, a pixel simply switches off.'],
[36.4,5.4,'Stack it all back, and every pixel lights its own part of the picture.']];
fs.mkdirSync('out',{recursive:true});
const ff=a=>execFileSync('ffmpeg',['-y','-loglevel','error',...a],{stdio:'inherit'});
async function open(){
  const browser=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
  const page=await browser.newPage();
  page.on('pageerror',e=>console.error(e.message));
  await page.goto(new URL('oled.html',import.meta.url).href);
  await page.waitForFunction(()=>window.ready,null,{timeout:600000});
  return{browser,page};
}
async function frames(shard,shards){
  const total=DUR*FPS,a=Math.floor(total*shard/shards),b=Math.floor(total*(shard+1)/shards);
  const{browser,page}=await open();
  const enc=spawn('ffmpeg',['-y','-loglevel','error','-f','image2pipe','-framerate',String(FPS),'-c:v','mjpeg','-i','-','-c:v','libx264','-crf','18','-pix_fmt','yuv420p',`out/part${String(shard).padStart(2,'0')}.mp4`],{stdio:['pipe','inherit','inherit']});
  for(let i=a;i<b;i++){
    const url=await page.evaluate(([t,n])=>{window.seek(t,n);return document.getElementById('v').toDataURL('image/jpeg',.95)},[i/FPS,SAMPLES]);
    if(!enc.stdin.write(Buffer.from(url.split(',')[1],'base64')))await once(enc.stdin,'drain');
    if((i-a)%30===0)console.log(`frame ${i-a}/${b-a}`);
  }
  enc.stdin.end();const[code]=await once(enc,'close');await browser.close();
  if(code)throw new Error('ffmpeg failed');
}
async function mux(){
  const key=process.env.ELEVENLABS_API_KEY;
  if(!key)throw new Error('ELEVENLABS_API_KEY is not set');
  const inputs=[],chains=[];
  for(const[i,[start,slot,text]]of LINES.entries()){
    const res=await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE}?output_format=mp3_44100_128`,{method:'POST',headers:{'xi-api-key':key,'content-type':'application/json'},body:JSON.stringify({text,model_id:'eleven_multilingual_v2'})});
    if(!res.ok)throw new Error(`ElevenLabs ${res.status}: ${await res.text()}`);
    const file=`out/vo${i}.mp3`;fs.writeFileSync(file,Buffer.from(await res.arrayBuffer()));
    const len=+execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',file]);
    const tempo=Math.min(1.3,Math.max(1,len/slot));
    if(len/tempo>slot+.1)console.warn(`line ${i+1} runs past its slot`);
    inputs.push('-i',file);
    chains.push(`[${i+2}:a]atempo=${tempo},aresample=48000,adelay=${Math.round(start*1000)}:all=1[v${i}]`);
  }
  const{browser,page}=await open();
  fs.writeFileSync('out/sfx.raw',Buffer.from(await page.evaluate(()=>window.renderAudio()),'base64'));
  await browser.close();
  const parts=fs.readdirSync('out').filter(f=>/^part\d+\.mp4$/.test(f)).sort();
  fs.writeFileSync('out/list.txt',parts.map(f=>`file '${f}'`).join('\n'));
  const filter=chains.join(';')+`;[1:a]volume=0.45[s];[s]${LINES.map((_,i)=>`[v${i}]`).join('')}amix=inputs=${LINES.length+1}:normalize=0,loudnorm=I=-15:TP=-1.5[a]`;
  ff(['-f','concat','-safe','0','-i','out/list.txt','-f','s16le','-ar','48000','-ac','1','-i','out/sfx.raw',...inputs,'-filter_complex',filter,'-map','0:v','-map','[a]','-c:v','copy','-c:a','aac','-b:a','192k','-ar','48000','-t',String(DUR),'out/oled.mp4']);
}
const[mode,shard='0',shards='1']=process.argv.slice(2);
if(mode==='frames')await frames(+shard,+shards);
else if(mode==='mux')await mux();
else{await frames(0,1);await mux()}
