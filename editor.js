const desk=document.querySelector(".app");
const stripView=document.querySelector(".motion-actions");
const stripBody=document.querySelector(".timeline-strip");
let zoom=1;
let editorTab="layout";
const mediaType="application/x-studio-asset";

function initEditor() {
  const panel=staticPanel.querySelector(".panel-scroll");
  const [layout,style,options]=panel.querySelectorAll(":scope > section");
  layout.id="layout";
  style.id="stylePage";
  options.id="options";
  const transform=layout.querySelector("details");
  transform.id="position";
  transform.open=true;
  transform.append(byId("alignBar"));
  panel.append(transform);
  staticPanel.querySelector(".panel-header").remove();
  staticPanel.insertAdjacentHTML("afterbegin",`
    <div id="library">
      <div class="lib-head"><strong>资源管理器</strong><button id="importAsset">＋ 图片 / 音频</button>
      <input type="file" id="assetFiles" accept="audio/*,image/*" multiple hidden></div>
      <div class="draft"><textarea rows="2" id="draftText" placeholder="输入文字，换行可分段"></textarea><button id="storeText">存入素材</button></div>
      <div id="assets"></div>
    </div>
    <div id="resourceGrip" class="grip"></div>
    <div id="editorTools">
      <div id="modeRow"><strong>排版</strong></div>
      <nav id="tabs"><button data-tab="layout">文字</button><button data-tab="options">参数</button><button data-tab="stylePage">样式</button><button data-tab="position">位置</button></nav>
    </div>`);
  controls.mode.parentElement.replaceWith(controls.mode);
  controls.mode.onchange=()=>{
    pauseAnimation();
    selectLayer(null);
    switchTab("layout");
  };
  byId("modeRow").append(controls.mode);
  layout.querySelector(".section-title").remove();
  controls.textInput.parentElement.firstChild.textContent="";
  byId("layout").prepend(controls.textInput.parentElement);
  for(const button of byId("tabs").children) button.onclick=()=>switchTab(button.dataset.tab);
  switchTab("layout");
  const tools=document.querySelector(".key-tools");
  tools.insertAdjacentHTML("beforeend",`<div id="zoomTools"><button id="zoomOut" title="缩小时间轴">−</button><button id="zoomReset" title="显示完整时间轴">100%</button><button id="zoomIn" title="放大时间轴">＋</button></div>`);
  byId("openSettings").before(byId("zoomTools"));
  byId("zoomOut").onclick=()=>changeZoom(zoom/1.35);
  byId("zoomIn").onclick=()=>changeZoom(zoom*1.35);
  byId("zoomReset").onclick=()=>changeZoom(1);
  byId("zoomReset").title="点击恢复全览 · 滚轮缩放 · Alt + 滚轮上下滚动";
  stripView.addEventListener("wheel",event=>{
    if(event.shiftKey || Math.abs(event.deltaX)>Math.abs(event.deltaY)) return;
    if(event.altKey) {event.preventDefault();stripView.scrollTop+=event.deltaY;return;}
    event.preventDefault();
    changeZoom(zoom*Math.exp(-event.deltaY*.002),event.clientX);
  },{passive:false});
  for(const side of ["left","right","bottom"]) {
    const handle=document.createElement("div");
    handle.className="grip "+side;
    handle.title="拖动调整大小，双击恢复";
    desk.append(handle);
    resizeHandle(handle,side);
  }
  resizeHandle(byId("resourceGrip"),"resources");
  new ResizeObserver(()=>applyCanvasZoom()).observe(canvas.parentElement);
  byId("lanes").insertAdjacentHTML("beforebegin",'<div id="joins"></div>');
  byId("keyLane").insertAdjacentHTML("afterend",'<div id="backgroundLane" class="media-lane"></div><div id="audioLane" class="media-lane"></div>');
  stripBody.addEventListener("dragover",event=>{
    if(event.dataTransfer.types.includes(mediaType)) event.preventDefault();
  });
  stripBody.addEventListener("drop",event=>{
    const asset=library.get(event.dataTransfer.getData(mediaType));
    if(!asset) return;
    event.preventDefault();
    const rect=byId("lanes").getBoundingClientRect();
    const fraction=event.clientX-rect.left<10 ? 0 : clamp((event.clientX-rect.left)/rect.width,0,1);
    insertAsset(asset,fraction*totalTime());
  });
  initLibrary();
  enableImageDrag();
  initTransitions();
  byId("addClip").textContent="＋ 文字";
  byId("addClip").onclick=()=>{
    if(byId("draftText").value.trim()) byId("storeText").click();
    else byId("draftText").focus();
  };
  byId("randomize").title="重新随机排版";
  document.querySelector(".viewer-title").firstChild.textContent="预览";
}

function switchTab(id) {
  editorTab=id;
  for(const button of byId("tabs").children) {
    button.classList.toggle("chosen",button.dataset.tab===id);
    byId(button.dataset.tab).classList.toggle("inactive",button.dataset.tab!==id);
  }
  document.querySelector(".panel-scroll").scrollTop=0;
}

function showField(field) {
  switchTab(field.closest(".panel-scroll > *").id);
}

function parameterVisible(input) {
  for(let node=input;node && !node.classList.contains("panel-scroll");node=node.parentElement) {
    if(node.hidden || node.style.display==="none") return false;
  }
  return true;
}

function resizeHandle(handle,side) {
  const variable="--"+side;
  handle.ondblclick=()=>desk.style.removeProperty(variable);
  handle.onpointerdown=event=>{
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove=e=>{
      const rect=desk.getBoundingClientRect();
      const viewer=document.querySelector("main").getBoundingClientRect();
      const left=staticPanel.offsetWidth, right=document.querySelector(".motion-sidebar").offsetWidth;
      const heights=staticPanel.clientHeight;
      const sizes={
        left:clamp(e.clientX-rect.left-8,210,rect.width-right-310),
        right:clamp(rect.right-e.clientX-8,195,rect.width-left-310),
        bottom:clamp(rect.bottom-e.clientY-8,185,rect.height-305),
        resources:clamp(e.clientY-viewer.top-3,119,heights-143)
      };
      desk.style.setProperty(variable,sizes[side]+"px");
    };
    handle.onlostpointercapture=()=>handle.onpointermove=null;
  };
}

function changeZoom(scale,clientX) {
  const rect=stripBody.getBoundingClientRect();
  const anchor=clientX ?? stripView.getBoundingClientRect().left+stripView.clientWidth/2;
  const fraction=clamp((anchor-rect.left)/rect.width,0,1);
  zoom=clamp(scale,.5,Math.max(8,totalTime()*2));
  stripBody.style.width=percent(zoom);
  stripView.scrollLeft+=fraction*(stripBody.clientWidth-rect.width);
  byId("zoomReset").textContent=Math.round(zoom*100)+"%";
  drawLanes();
  drawTransitions();
}

function scrollToPlayback() {
  if(!animationPlaying || zoom<=1) return;
  const x=animationTime/totalTime()*stripBody.clientWidth;
  if(x<stripView.scrollLeft || x>stripView.scrollLeft+stripView.clientWidth-28) stripView.scrollLeft=x;
}

function insertAsset(asset,time) {
  pauseAnimation();
  if(asset.kind!=="text") {
    addLayer(asset,time);
    return;
  }
  selectLayer(null);
  rememberClip();
  const state=clonePlain(currentClip().state);
  Object.assign(state.values,{textInput:asset.text,mode:"plain",minSize:"64",posX:"0",posY:"0",scaleText:"100",glitch:false});
  state.phaseEffects={enter:[],loop:[],exit:[]};
  state.activeMotionKey="";
  state.windows={};
  state.tracks={};
  const empty=clips.length===1 && !controls.textInput.value.trim();
  const index=clips.findIndex((clip,i)=>time<startOf(i)+clip.duration/2);
  selected=empty ? 0 : index<0 ? clips.length : index;
  clips.splice(selected,empty?1:0,{duration:empty?clips[0].duration:4,state});
  loadClip(state);
  switchTab("layout");
  seek(startOf(selected));
  pushHistorySnapshot();
}
