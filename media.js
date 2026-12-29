const library=new Map();
const exampleTexts=[
  "滚滚长江东逝水",
  `　話說天下大勢，分久必合，合久必分。
周末七國分爭，併入於秦。
及秦滅之後，楚、漢分爭，又併入於漢。
漢朝自高祖斬白蛇而起義，一統天下。
後來光武中興，傳至獻帝，遂分為三國。
推其致亂之由，殆始於桓、靈二帝。
桓帝禁錮善類，崇信宦官。
及桓帝崩，靈帝即位，大將軍竇武、太傅陳蕃，共相輔佐。
時有宦官曹節等弄權，竇武、陳蕃謀誅之，作事不密，反為所害，中涓自此愈橫。`
];
for (const [index,text] of exampleTexts.entries()) {
  const id="example-"+index;
  library.set(id,{id,kind:"text",name:text,text,builtin:true,created:-index});
}
let media=[],selectedLayer=null;
let audioContext;
let playingSources=[];
const libraryDB=new Promise((resolve,reject)=>{
  const request=indexedDB.open("TextStudioAssets",1);
  request.onupgradeneeded=()=>request.result.createObjectStore("assets",{keyPath:"id"});
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
});

async function assetRequest(method,value) {
  const db=await libraryDB;
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction("assets",method==="getAll"?"readonly":"readwrite");
    const request=transaction.objectStore("assets")[method](value);
    transaction.oncomplete=()=>resolve(request.result);
    transaction.onabort=()=>reject(transaction.error);
  });
}

async function prepareAsset(record,save=true) {
  const asset={...record};
  if(asset.kind==="audio") {
    const decoder=new OfflineAudioContext(2,1,48000);
    asset.buffer=await decoder.decodeAudioData(await asset.file.arrayBuffer());
    const data=asset.buffer.getChannelData(0);
    asset.peaks=[];
    const step=Math.ceil(data.length/800);
    for(let i=0;i<data.length;i+=step) {
      let peak=0;
      for(let j=i;j<Math.min(i+step,data.length);j+=4) peak=Math.max(peak,Math.abs(data[j]));
      asset.peaks.push(peak);
    }
  }
  if(asset.kind==="image") asset.bitmap=await createImageBitmap(asset.file);
  if(save) await assetRequest("put",record);
  library.set(asset.id,asset);
  paintLibrary();
  queueDraw(false);
}

async function initLibrary() {
  paintLibrary();
  byId("storeText").onclick=async()=>{
    const text=byId("draftText").value.trim();
    if(!text) return byId("draftText").focus();
    await prepareAsset({id:crypto.randomUUID(),kind:"text",text,name:text.split("\n")[0],created:Date.now()});
    byId("draftText").value="";
  };
  byId("draftText").onkeydown=e=>{
    if(e.ctrlKey && e.key==="Enter") byId("storeText").click();
  };
  byId("importAsset").onclick=()=>byId("assetFiles").click();
  byId("assetFiles").onchange=async e=>{
    const files=[...e.target.files];
    e.target.value="";
    for(const file of files) {
      const kind=file.type.startsWith("image/")?"image":"audio";
      try {
        await prepareAsset({id:crypto.randomUUID(),kind,file,name:file.name,created:Date.now()});
      } catch(error) {
        showStatus("读取失败 · "+file.name+" "+error.message,4500);
        throw error;
      }
    }
  };
  const records=await assetRequest("getAll");
  await Promise.all(records.map(record=>prepareAsset(record,false)));
  paintLibrary();
}

function paintLibrary() {
  const list=byId("assets");
  list.replaceChildren();
  if(!library.size) list.textContent="存入文字或导入文件，拖到时间轴使用";
  for(const asset of [...library.values()].sort((a,b)=>b.created-a.created)) {
    const item=document.createElement("div");
    item.className="asset";
    item.draggable=true;
    item.title=(asset.text || asset.name)+" · 拖到时间轴或点击＋";
    item.innerHTML='<b></b><span></span><button title="添加到时间轴">＋</button><button title="移出素材库">×</button>';
    item.querySelector("b").textContent={text:"T",image:"图",audio:"♫"}[asset.kind];
    item.querySelector("span").textContent=asset.name+(asset.buffer?" · "+asset.buffer.duration.toFixed(1)+"s":"");
    if(asset.bitmap) {
      const thumb=document.createElement("canvas");
      thumb.width=40;
      thumb.height=30;
      thumb.getContext("2d").drawImage(asset.bitmap,0,0,40,30);
      item.firstChild.replaceWith(thumb);
    }
    item.ondragstart=e=>e.dataTransfer.setData(mediaType,asset.id);
    item.querySelector("button").onclick=()=>insertAsset(asset,asset.kind==="text"?totalTime():animationTime);
    if(asset.builtin) {
      item.lastChild.remove();
      item.querySelector("b").textContent="示例";
    } else item.lastChild.onclick=async()=>{
      if(media.some(layer=>layer.asset===asset.id)) return showStatus("请先移除时间轴上的对应素材");
      await assetRequest("delete",asset.id);
      library.delete(asset.id);
      paintLibrary();
    };
    list.append(item);
  }
}

async function packMedia(layers) {
  return Promise.all([...new Set(layers.map(layer=>layer.asset))].map(async id=>{
    const {file,name,kind,created}=library.get(id);
    const data=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(file);
    });
    return {id,name,kind,created,data};
  }));
}

async function unpackMedia(records) {
  for(const {data,...record} of records) {
    if(library.has(record.id)) continue;
    if(!data.startsWith("data:")) throw new Error("素材文件格式错误");
    const blob=await (await fetch(data)).blob();
    await prepareAsset({...record,file:new File([blob],record.name,{type:blob.type})});
  }
}

function addLayer(asset,time) {
  const start=time>=totalTime()-.05?0:time;
  const duration=Math.min(totalTime()-start,asset.buffer?.duration??totalTime());
  const layer={id:crypto.randomUUID(),kind:asset.kind,asset:asset.id,start,duration,offset:0,
    x:0,y:0,scale:100,opacity:100,angle:0,volume:100,animation:"none",amount:20,fit:"cover"};
  media.push(layer);
  selectLayer(layer);
  seek(start);
  pushHistorySnapshot();
}

function selectLayer(layer) {
  selectedLayer=layer;
  const inspector=byId("layerEditor");
  const title=document.querySelector(".motion-sidebar .panel-title");
  title.textContent=layer ? (layer.kind==="image"?"背景图层":"音频设置") : "动画效果";
  if(!inspector) return;
  inspector.hidden=!layer;
  byId("motionPanelHost").hidden=!!layer;
  if(!layer) return;
  inspector.innerHTML='<div class="layer-head"><strong></strong><button id="backText">返回文字</button></div>';
  inspector.querySelector("strong").textContent=layer.kind==="audio"?"音频片段":"背景图片";
  byId("backText").onclick=()=>{selectLayer(null);queueDraw(false)};
  function field(id,name,min,max,unit) {
    const label=document.createElement("label");
    label.innerHTML='<span>'+name+' <output></output></span><input type="range">';
    const input=label.lastChild;
    const output=label.querySelector("output");
    input.dataset.property=id;
    Object.assign(input,{min,max,value:layer[id]});
    output.textContent=input.value+unit;
    input.oninput=()=>{
      layer[id]=Number(input.value);
      output.textContent=input.value+unit;
      if(animationPlaying && layer.kind==="audio") playAudioTracks();
      queueDraw(false);
    };
    input.onchange=pushHistorySnapshot;
    inspector.append(label);
  }
  function dropdown(id,name,choices) {
    const label=document.createElement("label");
    label.textContent=name;
    const select=document.createElement("select");
    for(const [key,title] of Object.entries(choices)) select.add(new Option(title,key));
    select.value=layer[id];
    select.onchange=()=>{layer[id]=select.value;queueDraw()};
    label.append(select);
    inspector.append(label);
  }
  if(layer.kind==="audio") field("volume","音量",0,200,"%");
  else {
    dropdown("animation","图片动画",{none:"无",zoom:"缓慢推进",pull:"缓慢拉远",pan:"水平摇移",up:"向上移动",fade:"淡入淡出",rotate:"旋转",pulse:"呼吸"});
    field("amount","动画幅度",0,100,"%");
    dropdown("fit","显示方式",{cover:"铺满画布",contain:"完整显示"});
    field("x","水平位置",-100,100,"%");
    field("y","垂直位置",-100,100,"%");
    field("scale","缩放",1,300,"%");
    field("opacity","不透明度",0,100,"%");
    field("angle","旋转",-180,180,"°");
  }
  const remove=document.createElement("button");
  remove.textContent="从时间轴移除";
  remove.onclick=()=>{
    pauseAnimation();
    media=media.filter(m=>m!==layer);
    selectLayer(null);
    queueDraw();
  };
  inspector.append(remove);
}

function paintBackgrounds() {
  for(const layer of media) {
    const img=library.get(layer.asset)?.bitmap;
    if(!img || animationTime<layer.start || animationTime>layer.start+layer.duration) continue;
    const t=(animationTime-layer.start)/layer.duration;
    const a=layer.amount/100;
    const w=canvas.width,h=canvas.height;
    const fit=layer.fit==="cover"?Math.max:Math.min;
    let scale=fit(w/img.width,h/img.height)*layer.scale/100;
    let x=w*(.5+layer.x/100), y=h*(.5+layer.y/100), alpha=layer.opacity/100;
    let angle=layer.angle*Math.PI/180;
    switch(layer.animation) {
      case "zoom":scale*=1+t*a;break;
      case "pull":scale*=1+(1-t)*a;break;
      case "pan":scale*=1+a;x+=w*a*(t-.5);break;
      case "up":scale*=1+a;y-=h*a*(t-.5);break;
      case "fade":alpha*=Math.min(1,t/Math.max(.01,a/2),(1-t)/Math.max(.01,a/2));break;
      case "rotate":angle+=a*t*Math.PI*2;break;
      case "pulse":scale*=1+a*Math.sin(t*Math.PI);break;
    }
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.globalAlpha=alpha;
    ctx.scale(scale,scale);
    ctx.drawImage(img,-img.width/2,-img.height/2);
    ctx.restore();
  }
}

function drawMediaLanes() {
  for(const kind of ["audio","image"]) {
    const lane=byId(kind==="audio"?"audioLane":"backgroundLane");
    lane.replaceChildren();
    const layers=media.filter(m=>m.kind===kind);
    lane.style.height=Math.max(1,layers.length)*31+"px";
    lane.dataset.empty=kind==="audio"?"♫  音频轨 · 拖入音频":"▧  背景轨 · 拖入图片";
    layers.forEach((layer,index)=>{
      const asset=library.get(layer.asset);
      if(!asset) return;
      const total=totalTime();
      const start=layer.start,end=start+layer.duration,offset=layer.offset;
      const duration=asset.buffer?.duration??Infinity;
      const item=block(lane,"media-block",asset.name,start/total,layer.duration/total);
      item.classList.toggle("chosen",layer===selectedLayer);
      item.style.top=index*31+"px";
      item.insertAdjacentHTML("beforeend",'<i class="trim-left"></i><i class="trim-right"></i>');
      if(asset.buffer) {
        const wave=document.createElement("canvas");
        wave.width=800;
        wave.height=28;
        const context=wave.getContext("2d");
        context.fillStyle="#88f1ff85";
        const peak=Math.max(.001,...asset.peaks);
        for(let x=0;x<800;x++) {
          const bin=Math.floor((offset+layer.duration*x/800)/duration*asset.peaks.length);
          const h=asset.peaks[bin]*26/peak;
          context.fillRect(x,14-h/2,1,h);
        }
        item.prepend(wave);
      }
      bindDrag(item,(fraction,event)=>{
        const delta=fraction*total;
        if(event.target.matches(".trim-left")) {
          layer.start=clamp(start+delta,kind==="audio"?Math.max(0,start-offset):0,end-.05);
          layer.offset=kind==="audio"?offset+layer.start-start:0;
          layer.duration=end-layer.start;
        } else if(event.target.matches(".trim-right")) {
          layer.duration=clamp(end-start+delta,.05,Math.min(total-start,duration-offset));
        } else layer.start=clamp(start+delta,0,total-layer.duration);
        item.style.left=percent(layer.start/total);
        item.style.width=percent(layer.duration/total);
      },()=>{
        selectLayer(layer);
        seek(layer.start);
      });
    });
  }
}

function scheduleAudio(context,from) {
  const sources=[];
  for(const layer of media.filter(m=>m.kind==="audio")) {
    const buffer=library.get(layer.asset)?.buffer;
    const begin=Math.max(from,layer.start);
    const end=Math.min(totalTime(),layer.start+layer.duration);
    if(!buffer || end<=begin) continue;
    const source=context.createBufferSource();
    source.buffer=buffer;
    const gain=context.createGain();
    gain.gain.value=layer.volume/100;
    source.connect(gain).connect(context.destination);
    source.start(context.currentTime+begin-from,layer.offset+begin-layer.start,end-begin);
    sources.push(source);
  }
  return sources;
}

function stopAudioTracks() {
  for(const source of playingSources) source.stop();
  playingSources=[];
}

function playAudioTracks() {
  stopAudioTracks();
  if(!media.some(m=>m.kind==="audio")) return;
  audioContext ||= new AudioContext();
  audioContext.resume();
  playingSources=scheduleAudio(audioContext,animationTime);
}

async function mixAudio(duration) {
  const context=new OfflineAudioContext(2,Math.ceil(duration*48000),48000);
  scheduleAudio(context,0);
  return context.startRendering();
}

function fitMediaToTimeline() {
  const end=totalTime();
  for(const layer of media) {
    layer.start=Math.min(layer.start,end-.05);
    layer.duration=Math.min(layer.duration,end-layer.start);
  }
}

function enableImageDrag() {
  canvas.addEventListener("pointerdown",event=>{
    if(selectedLayer?.kind!=="image" || exportingWebm || manualRecording) return;
    pauseAnimation();
    const {x,y}=selectedLayer;
    const bounds=canvas.getBoundingClientRect();
    canvas.setPointerCapture(event.pointerId);
    canvas.onpointermove=e=>{
      for(const [key,value] of [["x",x+100*(e.clientX-event.clientX)/bounds.width],["y",y+100*(e.clientY-event.clientY)/bounds.height]]) {
        const field=byId("layerEditor").querySelector('[data-property="'+key+'"]');
        field.value=value;
        field.dispatchEvent(new Event("input"));
      }
    };
    canvas.onlostpointercapture=()=>{
      canvas.onpointermove=null;
      pushHistorySnapshot();
    };
  });
}
