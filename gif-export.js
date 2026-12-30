{
  const dialog=document.createElement("dialog");
  dialog.id="gifDialog";
  dialog.setAttribute("aria-labelledby","gifTitle");
  dialog.innerHTML=`
    <form method="dialog"><strong id="gifTitle">导出 GIF 动图</strong><button type="submit">取消</button></form>
    <div class="gif-options">
      <label>尺寸（最长边）
        <select id="gifSize"><option value="480">480 像素</option><option value="720" selected>720 像素</option><option value="1080">1080 像素</option><option value="0">原始尺寸</option></select>
      </label>
      <label>帧率
        <select id="gifFps"><option>10</option><option selected>15</option><option>20</option><option>25</option><option>30</option></select>
      </label>
    </div>
    <label class="gif-alpha"><input id="gifAlpha" type="checkbox">透明背景（移除底色和背景图片）</label>
    <p>完整时间轴 · 无限循环 · 无声音<br>透明 GIF 用细小网点表现淡化。保留完整半透明请导出透明 WebM。</p>
    <progress hidden max="1"></progress>
    <footer><output aria-live="polite"></output><button id="gifSave" type="button">开始导出</button></footer>`;
  document.querySelector(".app").append(dialog);
  const size=byId("gifSize"),fps=byId("gifFps"),alpha=byId("gifAlpha"),save=byId("gifSave");
  const info=dialog.querySelector("output"),bar=dialog.querySelector("progress");
  function dimensions(){
    const longest=Math.max(canvas.width,canvas.height);
    const ratio=Math.min(1,(Number(size.value)||longest)/longest);
    return [Math.round(canvas.width*ratio),Math.round(canvas.height*ratio)];
  }
  function summary(){
    info.textContent=dimensions().join(" × ")+" · "+Number(totalTime().toFixed(2))+" 秒";
  }
  size.onchange=summary;
  byId("exportGif").onclick=()=>{
    if(exportingWebm||manualRecording)return;
    pauseAnimation();
    summary();
    dialog.showModal();
  };

  // GIF 只有透明和不透明两种状态。固定网点的位置，透明度只决定显示多少个点。
  const bayer=[
     0,32, 8,40, 2,34,10,42, 48,16,56,24,50,18,58,26,
    12,44, 4,36,14,46, 6,38, 60,28,52,20,62,30,54,22,
     3,35,11,43, 1,33, 9,41, 51,19,59,27,49,17,57,25,
    15,47, 7,39,13,45, 5,37, 63,31,55,23,61,29,53,21
  ];
  function writeGifFrame(encoder,pixels,width,height,transparent,delay){
    const palette=gifenc.quantize(pixels,transparent?255:256);
    const indexed=gifenc.applyPalette(pixels,palette);
    // 给透明像素单独保留第 0 号颜色，避免把黑色文字也变透明。
    if(transparent){
      palette.unshift([0,0,0]);
      for(let y=0,i=0;y<height;y++){
        const row=(y%8)*8;
        for(let x=0;x<width;x++,i++){
          indexed[i]=pixels[4*i+3] > 4*bayer[row+x%8]+2 ? indexed[i]+1 : 0;
        }
      }
    }
    encoder.writeFrame(indexed,width,height,{palette,delay,repeat:0,transparent,transparentIndex:0,dispose:transparent?2:1});
  }

  save.onclick=async()=>{
    const previous=animationTime;
    const transparent=alpha.checked,rate=Number(fps.value);
    const duration=Math.round(totalTime()*100);
    const count=Math.max(1,Math.round(duration*rate/100));
    const [width,height]=dimensions();
    const buffer=document.createElement("canvas");
    buffer.width=width;
    buffer.height=height;
    const context=buffer.getContext("2d",{willReadFrequently:true});
    context.imageSmoothingQuality="high";
    const encoder=gifenc.GIFEncoder();
    exportingWebm=true;
    for(const field of [save,size,fps,alpha])field.disabled=true;
    bar.hidden=false;
    bar.value=0;
    try{
      await document.fonts.ready;
      for(let i=0;i<count;i++){
        if(!dialog.open)return;
        setAnimationTime(i*duration/count/100);
        render(transparent,false,transparent);
        context.clearRect(0,0,width,height);
        context.drawImage(canvas,0,0,width,height);
        // GIF 以百分之一秒计时。按累计时间取整，避免每帧的误差越积越多。
        const delay=10*(Math.round((i+1)*duration/count)-Math.round(i*duration/count));
        const pixels=context.getImageData(0,0,width,height).data;
        // 在最终尺寸上处理闪隐，避免缩放重新产生半透明边缘。
        if(transparent && snapFadeActive()) applySnapFade(pixels);
        writeGifFrame(encoder,pixels,width,height,transparent,delay);
        bar.value=(i+1)/count;
        info.textContent="正在生成 "+Math.round(bar.value*100)+"%";
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      if(!dialog.open)return;
      encoder.finish();
      downloadBlob(new Blob([encoder.bytesView()],{type:"image/gif"}),"文字剪辑-"+Date.now()+".gif");
      dialog.close();
      showStatus("GIF 已生成");
    }catch(error){
      info.textContent="导出失败 · "+error.message;
      throw error;
    }finally{
      exportingWebm=false;
      for(const field of [save,size,fps,alpha])field.disabled=false;
      bar.hidden=true;
      seek(previous);
    }
  };
}
