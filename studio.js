const byId = id => document.getElementById(id);
const shared = new Set(["canvasW","canvasH","animateFps","videoFormat","videoQuality","videoAlpha","timecodeInput"]);
const phases = {enter:"进场", loop:"循环", exit:"退场"};
const parameters = new Map();
let clips = [{duration:6}], selected = 0;
let tracks = {}, effectWindows = {}, frameEffects = [];
let editing = false;
const currentClip = () => clips[selected];
const totalTime = () => clips.reduce((sum,c) => sum+c.duration,0);
const startOf = index => clips.slice(0,index).reduce((sum,c) => sum+c.duration,0);
const localTime = () => animationTime-startOf(selected);
const clipProgress = () => clamp(localTime()/currentClip().duration,0,1);
const tick = () => Math.round(clipProgress()*1000);
const percent = value => value*100+"%";

function rememberClip() {
  currentClip().state = captureClip();
}

function captureAppState() {
  rememberClip();
  return {...currentClip().state, sequence:clonePlain(clips), media:clonePlain(media), selected};
}

function applyAppState(state) {
  pauseAnimation();
  clips = state.sequence ? clonePlain(state.sequence) : [{duration:Number(state.values.animateDuration)||6,state}];
  selected = state.selected || 0;
  media = clonePlain(state.media || []);
  selectLayer(null);
  for (const id of shared) {
    const field = controls[id];
    if (!(id in state.values)) continue;
    if (field.type === "checkbox") field.checked = state.values[id];
    else field.value = state.values[id];
  }
  loadClip(currentClip().state);
  syncVideoAlphaUI(false);
  setAnimationTime(startOf(selected));
  queueDraw(false);
}

function chooseClip(index) {
  if (index === selected) return;
  rememberClip();
  selected = index;
  loadClip(currentClip().state);
}

function seek(time) {
  pauseAnimation();
  setAnimationTime(clamp(time,0,totalTime()));
  draw();
}

function editSequence(action) {
  pauseAnimation();
  rememberClip();
  const clip = currentClip();
  selectLayer(null);
  if (action === "duplicateClip") {
    const next = clonePlain(clip);
    clips.splice(++selected,0,next);
  } else if (action === "removeClip" && clips.length>1) {
    clips.splice(selected,1);
    fitMediaToTimeline();
    selected = Math.min(selected,clips.length-1);
  } else {
    const target = clamp(selected+(action==="earlier"?-1:1),0,clips.length-1);
    clips.splice(selected,1);
    fitMediaToTimeline();
    clips.splice(target,0,clip);
    selected = target;
  }
  loadClip(currentClip().state);
  seek(startOf(selected));
  pushHistorySnapshot();

}

function sampleTrack(id) {
  const {points,curve} = tracks[id];
  const now = clipProgress()*1000;
  const i = points.findIndex(p=>p.t>=now);
  if (i<0) return points.at(-1).value;
  if (!i) return points[0].value;
  const a = points[i-1], b = points[i];
  const t = (now-a.t)/(b.t-a.t);
  return a.value+(b.value-a.value)*(curve==="smooth"?eased(t):t);
}

function writeKey(id, toggle, snapshot=true) {
  pauseAnimation();
  byId("parameter").value = id;
  const track = tracks[id] ||= {curve:"linear",points:[]};
  const points = track.points;
  const t = tick();
  const existing = points.findIndex(p=>p.t===t);
  if (existing>=0 && toggle) {
    points.splice(existing,1);
    if (!points.length) delete tracks[id];
  } else {
    const value = Number(controls[id].value);
    if (existing>=0) points[existing].value = value;
    else points.push({t,value});
    points.sort((a,b)=>a.t-b.t);
  }
  queueDraw(false);
  if (toggle && snapshot) pushHistorySnapshot();
}

function refreshParameterList() {
  const menu = byId("parameter");
  const previous = menu.value;
  const options = [];
  for (const [id,button] of parameters) {
    button.dataset.name=button.parentElement.firstElementChild.textContent;
    const visible = parameterVisible(controls[id]);
    if (!visible) continue;
    const prefix=controls[id].dataset.pointAxis ? pointIndex.selectedOptions[0].text+" · " : "";
    options.push(new Option(prefix+button.dataset.name+(tracks[id]?" ◆":""),id));
  }
  const signature = options.map(o=>o.value+o.text).join();
  if (menu.dataset.signature !== signature || menu.dataset.mode !== controls.mode.value) {
    const modeChanged = menu.dataset.mode !== controls.mode.value;
    menu.dataset.mode = controls.mode.value;
    menu.dataset.signature = signature;
    menu.replaceChildren(...options);
    if (isPointMode(controls.mode.value) && (modeChanged || !options.some(o=>o.value===previous))) menu.value=pointId("x");
    else if (modeChanged && controls.mode.value==="zipper") menu.value="zipOpen";
    else if(modeChanged && controls.mode.value==="plain") menu.value="minSize";
    else if (options.some(o=>o.value===previous)) menu.value=previous;
    syncStudio();
  }
}

function positionText() {
  const w = canvas.width, h = canvas.height;
  ctx.translate(w*(.5+num("posX")/100),h*(.5+num("posY")/100));
  ctx.scale(num("scaleText")/100,num("scaleText")/100);
  ctx.translate(-w/2,-h/2);
}

function effectsOf(state,duration) {
  const entries = [];
  for (const phase in phases) {
    for (const effect of state.phaseEffects[phase]) {
      if (!modeSupportsMotion(effect,state.values.mode)) continue;
      const key = motionSettingKey(effect,phase);
      const length = phase==="loop" ? 1 : Math.min(1,Number(state.values[phase+"Duration"])/duration);
      const range = state.windows?.[key] || (phase==="loop" ? [0,1] : phase==="enter" ? [0,length] : [1-length,1]);
      entries.push({phase,effect,key,range});
    }
  }
  return entries;
}

function followPlayhead() {
  let index=0;
  while(index<clips.length-1 && animationTime+1e-8>=startOf(index+1)) index++;
  chooseClip(index);
  const state = {values:{mode:controls.mode.value,enterDuration:num("enterDuration"),exitDuration:num("exitDuration")},
    phaseEffects:phaseEffectSets, windows:effectWindows};
  const progress = clipProgress();
  frameEffects = effectsOf(state,currentClip().duration).filter(entry=>{
    const [a,b] = entry.range;
    entry.progress = clamp((progress-a)/Math.max(.0001,b-a),0,1);
    return entry.phase==="enter" ? progress<=b : entry.phase==="exit" ? progress>=a : progress>=a && progress<=b;
  });
}

function block(parent,kind,label,left,width) {
  const element = document.createElement("button");
  element.className=kind;
  element.textContent=label;
  element.title=label;
  element.style.left=percent(left);
  if(width) element.style.width=percent(width);
  parent.append(element);
  return element;
}

function bindDrag(element,move,finish) {
  element.onpointerdown = event=>{
    if (exportingWebm || manualRecording) return;
    event.preventDefault();
    event.stopPropagation();
    pauseAnimation();
    editing=true;
    element.setPointerCapture(event.pointerId);
    const start=event.clientX;
    const width=byId("keyLane").clientWidth;
    let moved=false;
    element.onpointermove=e=>{
      const delta=e.clientX-start;
      if(Math.abs(delta)>2) moved=true;
      if(moved) move(delta/width,event);
    };
    element.onpointerup=element.onpointercancel=()=>{
      element.onpointermove=element.onpointerup=element.onpointercancel=null;
      editing=false;
      finish(moved);
      if(moved) pushHistorySnapshot();
      queueDraw(false);
    };
  };
}

function drawLanes() {
  rememberClip();
  const lanes=byId("lanes");
  lanes.replaceChildren();
  const total=totalTime();
  let rows=0;
  clips.forEach((clip,index)=>{
    const left=startOf(index)/total, width=clip.duration/total;
    const text=block(lanes,"text-block"+(index===selected?" chosen":""),clip.state.values.textInput||"拖入文字素材",left,width);
    enableClipTrim(text,index,total);
    text.onclick=e=>{
      if(e.target===text) {
        selectLayer(null);
        const clickTime=(e.clientX-lanes.getBoundingClientRect().left)/lanes.clientWidth*totalTime();
        seek(clamp(clickTime,startOf(index),startOf(index)+clip.duration-.00001));
      }
    };
    text.draggable=true;
    text.ondragstart=e=>{
      if(editing) return e.preventDefault();
      e.dataTransfer.setData("application/x-text-clip",String(index));
    };
    text.ondragover=e=>e.preventDefault();
    text.ondrop=e=>{
      e.preventDefault();
      if(!e.dataTransfer.types.includes("application/x-text-clip")) return;
      const source=Number(e.dataTransfer.getData("application/x-text-clip"));
      if (!clips[source] || source===index) return;
      rememberClip();
      clips.splice(index,0,clips.splice(source,1)[0]);
      selected=index;
      loadClip(currentClip().state);
      seek(startOf(index));
      pushHistorySnapshot();
    };
    const entries=effectsOf(clip.state,clip.duration);
    rows=Math.max(rows,entries.length);
    entries.forEach(({phase,effect,key,range},row)=>{
      const [a,b]=range;
      const item=block(lanes,"fx-block",phases[phase]+" · "+motionNames[effect],left+width*a,width*(b-a));
      item.style.bottom=32*(row+1)+"px";
      item.insertAdjacentHTML("afterbegin",'<i class="trim-left"></i>');
      item.insertAdjacentHTML("beforeend",'<i class="trim-right"></i><span title="移除效果">×</span>');
      let next=range;
      bindDrag(item,(delta,event)=>{
        const d=delta/width;
        const min=Math.min(.05,.1/clip.duration);
        const shift=clamp(d,-a,1-b);
        next=event.target.matches(".trim-left")?[clamp(a+d,0,b-min),b]:
          event.target.matches(".trim-right")?[a,clamp(b+d,a+min,1)]:[a+shift,b+shift];
        item.style.left=percent(left+width*next[0]);
        item.style.width=percent(width*(next[1]-next[0]));
        item.title=next.map(v=>(v*clip.duration).toFixed(2)+" 秒").join(" – ");
      },moved=>{
        selectLayer(null);
        chooseClip(index);
        if(moved) effectWindows[key]=next;
        setAnimationTime(startOf(index)+clip.duration*(next[0]+next[1])/2);
        if(!moved) {
          setMotionPhase(phase);
          setActiveMotion(effect);
        }
        draw();
      });
      item.querySelector("span").onpointerdown=e=>{
        e.stopPropagation();
        pauseAnimation();
        chooseClip(index);
        setAnimationTime(startOf(index));
        phaseEffectSets[phase].delete(effect);
        delete effectWindows[key];
        setActiveMotion("");
        syncMotionCardsFromPhase();
        queueDraw();
      };
    });
  });
  lanes.style.height=32*(rows+1)+"px";
  byId("earlier").disabled=selected===0;
  byId("later").disabled=selected===clips.length-1;
  byId("removeClip").disabled=clips.length===1;
  if(document.activeElement!==byId("clipLength")) byId("clipLength").value=currentClip().duration;
  const ruler=byId("ruler");
  ruler.replaceChildren();
  const ticks = Math.max(4,Math.floor(byId("lanes").clientWidth/85));
  for(let i=0;i<=ticks;i++){
    const mark=document.createElement("span");
    mark.textContent=Number((total*i/ticks).toFixed(2))+"s";
    ruler.append(mark);
  }
}

function syncStudio() {
  if(editing) return;
  const id=byId("parameter").value;
  for(const [key,button] of parameters) {
    const track=tracks[key];
    if(track) {
      controls[key].value=sampleTrack(key);
      byId(key+"Value").textContent=controls[key].value+valueLabels[key];
    }
    const on=track?.points.some(p=>p.t===tick());
    button.textContent=on?"◆":"◇";
    button.classList.toggle("recorded",!!track);
    button.title=(on?"删除":"添加")+button.dataset.name+"关键帧";
  }
  updatePointKey();
  const points=tracks[id]?.points||[];
  const on=points.some(p=>p.t===tick());
  byId("toggleKey").textContent=on?"◆ 删除":"◇ 添加";
  byId("previousKey").disabled=!points.some(p=>p.t<tick());
  byId("nextKey").disabled=!points.some(p=>p.t>tick());
  byId("easing").disabled=!points.length;
  byId("easing").value=tracks[id]?.curve||"linear";
  byId("playhead").style.left=percent(animationTime/totalTime());
  scrollToPlayback();
  if((animationPlaying || exportingWebm) && !controlsDirty) return;
  drawLanes();
  drawMediaLanes();
  drawTransitions();
  const markers=byId("markers");
  markers.replaceChildren();
  const left=startOf(selected)/totalTime(), width=currentClip().duration/totalTime();
  for(const point of points) {
    const marker=block(markers,"diamond","◆",left+width*point.t/1000);
    const initial=point.t;
    marker.title=(point.t/1000*currentClip().duration).toFixed(2)+" 秒 · "+point.value;
    bindDrag(marker,delta=>{
      const t=clamp(Math.round(initial+delta*1000/width),0,1000);
      if(points.some(p=>p!==point && p.t===t)) return;
      point.t=t;
      points.sort((a,b)=>a.t-b.t);
      marker.style.left=percent(left+width*t/1000);
    },()=>seek(startOf(selected)+Math.min(point.t/1000*currentClip().duration,currentClip().duration-(selected < clips.length-1 ? .00001 : 0))));
  }
}

function initStudio() {
  enableCanvasDrag();
  enableEffectDrop();
  byId("closeMotion").onclick=()=>{
    setActiveMotion("");
    queueDraw(false);
  };
  const app=document.querySelector(".app");
  const timeline=document.querySelector(".timeline-console");
  app.prepend(document.querySelector("header"));
  app.append(timeline);
  const tools=document.querySelector(".edit-tools");
  tools.prepend(byId("undoAction"),byId("redoAction"));
  const transport=document.querySelector(".transport-controls");
  transport.prepend(document.querySelector(".timeline-head"));
  document.querySelector(".header-actions").append(byId("exportWebm"));
  const settings=document.createElement("dialog");
  settings.id="settings";
  settings.innerHTML='<form method="dialog"><strong>时长与导出设置</strong><button>完成</button></form>';
  settings.append(document.querySelector(".motion-global-controls"),document.querySelector(".credits"));
  app.append(settings);
  byId("openSettings").onclick=()=>settings.showModal();
  byId("animateDurationWrap").hidden=true;
  document.querySelector(".viewer-title").append(document.querySelector(".header-canvas-size"),byId("canvasZoom"),byId("startFullscreenRecord"));
  const strip=document.querySelector(".timeline-strip");
  strip.append(byId("playhead"));
  byId("motionScrub").step="any";
  for(const id of ["duplicateClip","removeClip","earlier","later"]) byId(id).onclick=()=>editSequence(id);
  byId("clipLength").onchange=e=>{
    pauseAnimation();
    const ratio=clipProgress();
    currentClip().duration=clamp(Number(e.target.value),.5,120);
    fitMediaToTimeline();
    e.target.value=currentClip().duration;
    seek(startOf(selected)+ratio*currentClip().duration);
    pushHistorySnapshot();
  };
  for(const input of document.querySelectorAll(".panel-scroll input[type=range]")) {
    if(["seed","count","pointCount","faultCount","imageThreshold","axisBoxChance"].includes(input.id)) continue;
    const head=input.closest("label").querySelector(".control-head");
    if(!head || !byId(input.id+"Value")) continue;
    const button=document.createElement("button");
    button.className="key-button";
    button.dataset.name=head.firstElementChild.textContent;
    head.append(button);
    parameters.set(input.id,button);
    button.onclick=e=>{
      e.preventDefault();
      writeKey(input.id,true);
    };
    input.oninput=()=>{
      pauseAnimation();
      byId("parameter").value=input.id;
      if(input.dataset.pointAxis) storePoint();
      if(tracks[input.id]) writeKey(input.id,false);
    };
  }
  byId("toggleKey").onclick=()=>writeKey(byId("parameter").value,true);
  byId("parameter").onchange=()=>{
    const field=controls[byId("parameter").value];
    showField(field);
    field.scrollIntoView({block:"nearest"});
    syncStudio();
  };
  byId("easing").onchange=e=>{
    tracks[byId("parameter").value].curve=e.target.value;
    queueDraw();
  };
  for(const direction of [-1,1]) {
    byId(direction<0?"previousKey":"nextKey").onclick=()=>{
      const points=tracks[byId("parameter").value].points;
      const next=direction<0?points.findLast(p=>p.t<tick()):points.find(p=>p.t>tick());
      seek(startOf(selected)+currentClip().duration*next.t/1000-(next.t===1000 && selected < clips.length-1 ? .00001 : 0));
    };
  }
  for(const lane of [byId("keyLane"),byId("ruler"),byId("lanes")]){
    lane.onpointerdown=e=>{
      if(e.target.closest("button")) return;
      const rect=lane.getBoundingClientRect();
      lane.setPointerCapture(e.pointerId);
      const scrub=event=>seek(totalTime()*(event.clientX-rect.left)/rect.width);
      scrub(e);
      lane.onpointermove=scrub;
      lane.onpointerup=lane.onpointercancel=()=>lane.onpointermove=null;
    };
  }
  document.addEventListener("keydown",event=>{
    if(event.code!=="Space" || event.target.matches("textarea,input,select,button") || document.querySelector("dialog[open]") || exportingWebm) return;
    event.preventDefault();
    if(animationPlaying) pauseAnimation();
    else playAnimation();
  });
  controls.mode.value="plain";
  controls.axisLine.checked=false;
  controls.axisBox.checked=false;
  controls.zipStart.value=10;
  controls.zipOpen.value=0;
  controls.minSize.value=64;
  controls.textInput.value="";
  controls.fontColor.value="#f5f6fa";
  controls.bgColor.value="#101218";
  controls.layoutSize.value=84;
  document.title="文字剪辑台";
  document.querySelector("h1").textContent="文字剪辑台";
}

// 播放与导出按同一时间读取片段、动效和关键帧，编码速度不会改变成片时长。
async function exportSequence() {
  if (exportingWebm) return;
  pauseAnimation();
  exportingWebm=true;
  document.body.classList.add("is-exporting");
  const previousTime=animationTime;
  const previousScale=outputScale;
  const status=byId("downloadStatus");
  try {
    const {Output,BufferTarget,WebMOutputFormat,CanvasSource,AudioBufferSource}=Mediabunny;
    const duration=totalTime();
    const transparent=controls.videoAlpha.checked;
    const fps=num("animateFps");
    const count=Math.ceil(duration*fps-1e-8);
    outputScale=selectedVideoScale();
    setAnimationTime(0);
    render(transparent,false);
    const output=new Output({format:new WebMOutputFormat(),target:new BufferTarget()});
    // 逐帧保留透明度，WebM 将它和画面一起写入视频。
    const source=new CanvasSource(canvas,{
      codec:"vp9",
      alpha:transparent?"keep":"discard",
      bitrate:Math.round(canvas.width*canvas.height*fps*.15),
      hardwareAcceleration:"prefer-software"
    });
    output.addVideoTrack(source,{frameRate:fps});
    let audio,buffer;
    if(media.some(layer=>layer.kind==="audio")) {
      buffer=await mixAudio(duration);
      audio=new AudioBufferSource({codec:"opus",bitrate:128000});
      output.addAudioTrack(audio);
    }
    await output.start();
    if(audio) {
      await audio.add(buffer);
      audio.close();
    }
    for(let i=0;i<count;i++) {
      const time=i/fps;
      setAnimationTime(time);
      render(transparent,false);
      await source.add(time,Math.min(1/fps,duration-time));
      status.textContent="正在导出 "+Math.round((i+1)*100/count)+"%";
    }
    source.close();
    await output.finalize();
    const prefix=transparent?"文字剪辑-透明-":"文字剪辑-";
    downloadBlob(new Blob([output.target.buffer],{type:"video/webm"}),prefix+Date.now()+".webm");
    showStatus("视频已生成");
  } catch(error) {
    status.textContent="导出失败 · "+error.message;
    throw error;
  } finally {
    outputScale=previousScale;
    exportingWebm=false;
    document.body.classList.remove("is-exporting");
    setAnimationTime(previousTime);
    draw();
  }
}
function enableCanvasDrag() {
  canvas.addEventListener("pointerdown",event=>{
    if(selectedLayer || ["stones","scatter"].includes(controls.mode.value) || exportingWebm || manualRecording) return;
    pauseAnimation();
    canvas.setPointerCapture(event.pointerId);
    const rect=canvas.getBoundingClientRect();
    const x=num("posX"), y=num("posY");
    const move=e=>{
      controls.posX.value=x+100*(e.clientX-event.clientX)/rect.width;
      controls.posY.value=y+100*(e.clientY-event.clientY)/rect.height;
      for(const id of ["posX","posY"]) {
        if(tracks[id]) writeKey(id,false);
      }
      queueDraw(false);
    };
    canvas.addEventListener("pointermove",move);
    canvas.addEventListener("lostpointercapture",()=>{
      canvas.removeEventListener("pointermove",move);
      pushHistorySnapshot();
    },{once:true});
  });
}

function enableClipTrim(text,index,total) {
  const edge=document.createElement("i");
  edge.className="trim-right";
  edge.title="拖动调整片段时长";
  text.append(edge);
  const initial=clips[index].duration;
  let next=initial;
  bindDrag(edge,delta=>{
    next=clamp(Math.round((initial+delta*total)*10)/10,.5,120);
    text.style.width=percent(next/total);
    text.firstChild.textContent=next.toFixed(1)+" 秒";
  },()=>{
    chooseClip(index);
    currentClip().duration=next;
    fitMediaToTimeline();
    seek(startOf(index));
  });
}

// 从效果面板拖到某段文字上，按松开鼠标的位置确定开始时间。
function enableEffectDrop() {
  const lanes=byId("lanes");
  const type="application/x-text-motion";
  document.querySelectorAll(".motion-card").forEach(card=>{
    const effect=card.dataset.motionKey;
    if(effect==="none") return;
    card.draggable=true;
    card.ondragstart=e=>{
      if(card.getAttribute("aria-disabled")==="true") return e.preventDefault();
      e.dataTransfer.setData(type,effect);
      lanes.classList.add("drop-target");
    };
    card.ondragend=()=>lanes.classList.remove("drop-target");
  });
  lanes.addEventListener("dragover",e=>{
    if(e.dataTransfer.types.includes(type)) e.preventDefault();
  });
  lanes.addEventListener("drop",e=>{
    const effect=e.dataTransfer.getData(type);
    if(!effect) return;
    e.preventDefault();
    selectLayer(null);
    const phase=activeMotionPhase;
    const rect=lanes.getBoundingClientRect();
    const time=clamp((e.clientX-rect.left)/rect.width,0,.999999)*totalTime();
    seek(time);
    if(!modeSupportsMotion(effect)) {
      showStatus("当前文字排版不支持这个动效");
      return;
    }
    setMotionPhase(phase);
    const duration=currentClip().duration;
    const length=phase==="loop"? .5 : Math.min(1,num(phase+"Duration")/duration);
    const start=Math.min(clipProgress(),1-length);
    phaseEffectSets[phase].add(effect);
    effectWindows[motionSettingKey(effect,phase)]=[start,start+length];
    syncMotionCardsFromPhase();
    setActiveMotion(effect);
    queueDraw();
  });
}
