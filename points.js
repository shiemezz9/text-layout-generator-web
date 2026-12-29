const pointModes = ["stones", "scatter"];
const isPointMode = mode => pointModes.includes(mode);
const pointId = (axis, index=Number(pointIndex.value), mode=controls.mode.value) => mode + "Point" + (index+1) + axis.toUpperCase();
let visiblePoints = [];

function initPointControls() {
  for (const mode of pointModes) {
    for (let index=0; index<Number(controls.pointCount.max); index++) {
      const pair=document.createElement("div");
      pair.id=pointId("x",index,mode)+"Pair";
      pair.hidden=true;
      for (const axis of ["x","y"]) {
        const id=pointId(axis,index,mode);
        const label=document.createElement("label");
        const name=axis==="x"?"横向":"纵向";
        label.innerHTML=`<span class="control-head"><span>${name} ${axis.toUpperCase()}</span>
          <span class="value" id="${id}Value"></span></span>
          <input id="${id}" data-point-axis="${axis}" type="range" min="0" max="100" step="0.1" value="50">`;
        pair.append(label);
        controls[id]=label.querySelector("input");
        valueLabels[id]="%";
      }
      byId("pointSliders").append(pair);
    }
  }
  pointIndex.onchange=()=>{
    pauseAnimation();
    syncPointSelection();
    refreshParameterList();
    byId("parameter").value=pointId("x");
    queueDraw(false);
  };
  byId("pointKey").onclick=()=>{
    const axes=[pointId("y"),pointId("x")];
    const remove=axes.every(hasPointKey);
    for (const id of axes) {
      if (remove || !hasPointKey(id)) writeKey(id,true,false);
    }
    pushHistorySnapshot();
  };
  byId("randomize").addEventListener("click",()=>{
    const mode=controls.mode.value;
    if(isPointMode(mode)) pointStore(mode).value="[]";
  });
  canvas.addEventListener("pointerdown",beginPointDrag);
}

function syncPointSelection() {
  const mode=controls.mode.value;
  if(!isPointMode(mode)) return;
  const count=num("pointCount");
  if (pointIndex.options.length!==count || pointIndex.dataset.mode!==mode) {
    const index=Math.min(Number(pointIndex.value),count-1);
    const name=mode==="stones"?"石头":"飞散点";
    pointIndex.replaceChildren(...Array.from({length:count},(_,i)=>new Option(name+" "+(i+1),String(i))));
    pointIndex.value=String(index);
    pointIndex.dataset.mode=mode;
  }
  const pairId=pointId("x")+"Pair";
  for(const pair of byId("pointSliders").children) pair.hidden=pair.id!==pairId;
}

function hasPointKey(id) {
  return tracks[id]?.points.some(point=>point.t===tick());
}

function updatePointKey() {
  if (!isPointMode(controls.mode.value)) return;
  const on=hasPointKey(pointId("x")) && hasPointKey(pointId("y"));
  byId("pointKey").textContent=on?"◆ 删除位置帧":"◇ 位置关键帧";
  byId("pointKey").title=on?"同时删除当前位置的横向和纵向关键帧":"同时记录横向和纵向位置";
}

// 静态位置沿用工程中的画布比例，动画位置按当前片段的播放进度读取。
function arrangementPoints(mode,bounds) {
  const saved=JSON.parse(pointStore(mode).value);
  const random=mulberry32(num("seed"));
  const points=Array.from({length:num("pointCount")},(_,index)=>{
    const x=(bounds.x+bounds.w*(.1+.8*random()))/canvas.width;
    const y=(bounds.y+bounds.h*(.1+.8*random()))/canvas.height;
    const position=saved[index] || {x,y};
    const result={};
    for(const axis of ["x","y"]) {
      const id=pointId(axis,index,mode);
      const value=tracks[id]?sampleTrack(id):position[axis]*100;
      result[axis]=value/100*(axis==="x"?canvas.width:canvas.height);
      if(index===Number(pointIndex.value)) {
        controls[id].value=value;
        byId(id+"Value").textContent=controls[id].value+"%";
      }
    }
    return result;
  });
  visiblePoints=points;
  return points;
}

function storePoint() {
  const store=pointStore(controls.mode.value);
  const saved=JSON.parse(store.value);
  saved[Number(pointIndex.value)]={x:Number(controls[pointId("x")].value)/100,y:Number(controls[pointId("y")].value)/100};
  store.value=JSON.stringify(saved);
}

function drawPointGuides() {
  if(!isPointMode(controls.mode.value)) return;
  const unit=canvas.width/canvas.getBoundingClientRect().width/(num("scaleText")/100);
  ctx.save();
  positionText();
  ctx.font="bold "+12*unit+"px sans-serif";
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  visiblePoints.forEach(({x,y},index)=>{
    const active=index===Number(pointIndex.value);
    ctx.beginPath();
    ctx.arc(x,y,unit*10,0,2*Math.PI);
    ctx.fillStyle=active?"#54e2cf":"#1b283a";
    ctx.fill();
    ctx.strokeStyle=active?"#112734":"#e8f9ff";
    ctx.lineWidth=1.4*unit;
    ctx.stroke();
    ctx.fillStyle=active?"#0a2624":"white";
    ctx.fillText(String(index+1),x,y);
  });
  ctx.restore();
}

function beginPointDrag(event) {
  if(!isPointMode(controls.mode.value) || selectedLayer || exportingWebm || manualRecording || event.button!==0) return;
  pauseAnimation();
  const rect=canvas.getBoundingClientRect();
  const scale=num("scaleText")/100;
  // 将鼠标位置换回文字移动、缩放之前的坐标。
  function position(e) {
    return {
      x:.5+((e.clientX-rect.left)/rect.width-.5-num("posX")/100)/scale,
      y:.5+((e.clientY-rect.top)/rect.height-.5-num("posY")/100)/scale
    };
  }
  const start=position(event);
  const hit=visiblePoints.findIndex(p=>Math.hypot((p.x/canvas.width-start.x)*rect.width,(p.y/canvas.height-start.y)*rect.height)*scale<=13);
  if(hit>=0) {
    pointIndex.value=String(hit);
    pointIndex.onchange();
  }
  function move(e) {
    const point=position(e);
    for(const axis of ["y","x"]) {
      const id=pointId(axis);
      controls[id].value=point[axis]*100;
      if(tracks[id]) writeKey(id,false);
    }
    storePoint();
    queueDraw(false);
  }
  canvas.setPointerCapture(event.pointerId);
  if(hit<0) move(event);
  canvas.addEventListener("pointermove",move);
  canvas.addEventListener("lostpointercapture",()=>{
    canvas.removeEventListener("pointermove",move);
    pushHistorySnapshot();
  },{once:true});
}
