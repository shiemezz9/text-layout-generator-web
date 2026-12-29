const transitionNames={none:"直接切换",particles:"粒子重组",page:"翻书换页",wipe:"逐行揭开",fade:"交叉淡化"};
let transitionIndex=0;
let previousFrame=null;

function initTransitions() {
  desk.insertAdjacentHTML("beforeend",`<dialog id="transitionDialog">
    <form method="dialog"><strong>文字转场</strong><button>取消</button></form>
    <select id="transitionKind"></select>
    <label>持续时间（秒）<input type="number" id="transitionLength" min=".1" max="5" step=".1" value="1"></label>
    <button id="setTransition">应用并预览</button></dialog>`);
  for(const [key,name] of Object.entries(transitionNames)) byId("transitionKind").add(new Option(name,key));
  byId("setTransition").onclick=()=>{
    const clip=clips[transitionIndex];
    const type=byId("transitionKind").value;
    const seconds=clamp(Number(byId("transitionLength").value),.1,Math.min(5,clip.duration));
    clip.transition=type==="none"?null:{type,seconds};
    byId("transitionDialog").close();
    selectLayer(null);
    seek(startOf(transitionIndex));
    pushHistorySnapshot();
    playAnimation();
  };
}

function drawTransitions() {
  const joins=byId("joins");
  joins.replaceChildren();
  for(let index=1;index<clips.length;index++) {
    const clip=clips[index];
    const join=block(joins,"join",clip.transition?transitionNames[clip.transition.type]:"＋ 转场",startOf(index)/totalTime());
    join.onclick=()=>{
      pauseAnimation();
      transitionIndex=index;
      byId("transitionKind").value=clip.transition?.type||"particles";
      byId("transitionLength").max=Math.min(clip.duration,5);
      byId("transitionLength").value=Math.min(clip.duration,clip.transition?.seconds||1);
      byId("transitionDialog").showModal();
    };
  }
}

function paintPlain() {
  const lines=controls.textInput.value.split("\n").map(line=>Array.from(line));
  const max=Math.max(1,...lines.map(line=>line.length));
  const size=Math.min(num("minSize"),canvas.width*.9/max,canvas.height*.9/(lines.length*1.4));
  lines.forEach((line,row)=>{
    const y=canvas.height/2+(row-(lines.length-1)/2)*size*1.4;
    const left=alignedStart(canvas.width*.05,canvas.width*.95-line.length*size,(canvas.width-line.length*size)/2);
    line.forEach((char,i)=>drawText(char,left+(i+.5)*size,y,size,0,1,0));
  });
}

// 切换时单独绘制文字，背景图片始终按自己的时间播放。
function textSurface(mode,rng,chars) {
  const layer=document.createElement("canvas");
  layer.width=canvas.width;
  layer.height=canvas.height;
  const target=ctx;
  ctx=layer.getContext("2d");
  try {
    positionText();
    drawMotionIndex=0;
    paintMode(mode,rng,chars);
  } finally {
    ctx=target;
  }
  return layer;
}

function previousText() {
  const savedTime=animationTime;
  const savedIndex=selected;
  const savedState=captureClip();
  const savedDirty=controlsDirty;
  const savedEffects=frameEffects;
  selected--;
  animationTime=startOf(savedIndex)-.00001;
  loadClip(currentClip().state);
  followPlayhead();
  const layer=textSurface(controls.mode.value,mulberry32(num("seed")),cleanText());
  selected=savedIndex;
  animationTime=savedTime;
  loadClip(savedState);
  controlsDirty=savedDirty;
  frameEffects=savedEffects;
  return layer;
}

function sampleInk(surface) {
  const scale=Math.min(1,760/surface.width,600/surface.height);
  const reduced=document.createElement("canvas");
  reduced.width=Math.max(1,Math.round(surface.width*scale));
  reduced.height=Math.max(1,Math.round(surface.height*scale));
  const brush=reduced.getContext("2d");
  brush.drawImage(surface,0,0,reduced.width,reduced.height);
  const pixels=brush.getImageData(0,0,reduced.width,reduced.height).data;
  const dots=[];
  for(let i=0;i<pixels.length;i+=4) {
    if(pixels[i+3]>70) dots.push({x:(i/4%reduced.width)/scale,y:Math.floor(i/4/reduced.width)/scale});
  }
  return dots;
}

function particles(old,next,t) {
  if(!previousFrame.dots) previousFrame.dots=sampleInk(old);
  const from=previousFrame.dots,to=sampleInk(next);
  const count=Math.min(6000,Math.max(from.length,to.length));
  const random=mulberry32(738);
  const size=Math.max(1,canvas.width/650);
  const mix=eased(t);
  ctx.globalAlpha=1-eased(t*4);
  ctx.drawImage(old,0,0);
  ctx.globalAlpha=eased((t-.75)*4);
  ctx.drawImage(next,0,0);
  ctx.globalAlpha=Math.min(1,4*t,4*(1-t));
  ctx.fillStyle=controls.fontColor.value;
  const spread=Math.sin(Math.PI*t)*Math.min(canvas.width,canvas.height)*.38;
  const center={x:canvas.width/2,y:canvas.height/2};
  for(let i=0;i<count;i++) {
    const a=from[Math.floor(random()*from.length)]||center;
    const b=to[Math.floor(random()*to.length)]||center;
    const x=a.x+(b.x-a.x)*mix+spread*(random()*2-1);
    const y=a.y+(b.y-a.y)*mix+spread*(random()*2-1);
    ctx.fillRect(x,y,size,size);
  }
}

function paintSequence(mode,rng,chars) {
  const transition=currentClip().transition;
  const duration=transition && Math.min(transition.seconds,currentClip().duration);
  if(!selected || !duration || localTime()>=duration) {
    previousFrame=null;
    positionText();
    paintMode(mode,rng,chars);
    return;
  }
  if(previousFrame?.clip!==currentClip() || previousFrame.width!==canvas.width || previousFrame.height!==canvas.height) {
    previousFrame={clip:currentClip(),width:canvas.width,height:canvas.height,surface:previousText()};
  }
  const old=previousFrame.surface;
  const next=textSurface(mode,rng,chars);
  const t=clamp(localTime()/duration,0,1);
  const progress=eased(t);
  if(transition.type==="particles") particles(old,next,t);
  if(transition.type==="fade") {
    ctx.globalAlpha=1-progress;
    ctx.drawImage(old,0,0);
    ctx.globalAlpha=progress;
    ctx.drawImage(next,0,0);
  }
  if(transition.type==="page") {
    const angle=progress*Math.PI;
    const width=Math.abs(Math.cos(angle));
    ctx.translate(canvas.width/2,canvas.height/2);
    ctx.transform(width,Math.sin(angle)*.18*(t<.5?1:-1),0,1,0,0);
    ctx.drawImage(t<.5?old:next,-canvas.width/2,-canvas.height/2);
  }
  if(transition.type==="wipe") {
    const edge=canvas.height*progress;
    if(edge<canvas.height) ctx.drawImage(old,0,edge,canvas.width,canvas.height-edge,0,edge,canvas.width,canvas.height-edge);
    if(edge>0) ctx.drawImage(next,0,0,canvas.width,edge,0,0,canvas.width,edge);
  }
}
