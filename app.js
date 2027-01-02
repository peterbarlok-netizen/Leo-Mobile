
const GATE_SPOT_API='https://leo-gate-proxy.peter-barlok.workers.dev';
let gateRequestQueue=Promise.resolve(),gateLastRequestAt=0;
async function gateApi(path){
 const run=async()=>{
  const wait=Math.max(0,450-(Date.now()-gateLastRequestAt));if(wait)await new Promise(resolve=>setTimeout(resolve,wait));
  for(let attempt=0;attempt<4;attempt++){
   gateLastRequestAt=Date.now();
   const r=await fetch(GATE_SPOT_API+path,{cache:'no-store'});
   if(r.status===429){const retry=Number(r.headers.get('Retry-After'))||Math.min(2**attempt*2,15);if(attempt<3){await new Promise(resolve=>setTimeout(resolve,retry*1000));continue;}}
   if(!r.ok){let detail='';try{const body=await r.clone().json();detail=body.message||body.label||body.error||JSON.stringify(body)}catch(e){try{detail=(await r.clone().text()).slice(0,240)}catch(_){}}throw Error('Gate.io Proxy HTTP '+r.status+(detail?' · '+detail:''));}
   return r.json();
  }
  throw Error('Gate.io Proxy HTTP 429 · Rate limit after retries');
 };
 const result=gateRequestQueue.then(run,run);gateRequestQueue=result.then(()=>undefined,()=>undefined);return result;
}
function gateCandlesToBinance(rows){
 if(!Array.isArray(rows))throw Error('Ungültige Gate.io-Kerzendaten');
 const converted=rows.map(x=>[Number(x[0])*1000,String(x[5]),String(x[3]),String(x[4]),String(x[2]),String(x[1]),'0','0','0','0','0','0']);
 return converted.sort((a,b)=>Number(a[0])-Number(b[0]));
}
async function fetchGateKlinesRange(pair,interval,days){
 const end=Math.floor(Date.now()/1000),start=end-days*86400,all=[];let cursor=start;
 const map={'1m':'1m','5m':'5m','15m':'15m','1h':'1h','4h':'4h','1d':'1d'};
 const gateInterval=map[interval];if(!gateInterval)throw Error('Nicht unterstütztes Gate.io-Intervall: '+interval);
 const secondsPerCandle=interval==='1m'?60:interval==='5m'?300:interval==='15m'?900:interval==='1h'?3600:interval==='4h'?14400:86400;
 while(cursor<end){
  // Gate.io allows at most 1000 points. Use 999 intervals because
  // both endpoints are inclusive, then advance by one full candle.
  const to=Math.min(end,cursor+999*secondsPerCandle);
  const rows=await gateApi('/spot/candlesticks?currency_pair='+pair+'&interval='+gateInterval+'&from='+cursor+'&to='+to);
  if(!Array.isArray(rows)||!rows.length)break;
  all.push(...rows);
  const last=Math.max(...rows.map(x=>Number(x[0])));
  if(last<cursor)break;
  cursor=last+secondsPerCandle;
  if(rows.length<1000)break;
 }
 return gateCandlesToBinance(all.sort((a,b)=>Number(a[0])-Number(b[0])));
}
const API='https://data-api.binance.vision/api/v3';const $=id=>document.getElementById(id);const fmt=n=>Number(n).toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2});const pct=n=>(n>=0?'+':'')+n.toFixed(2).replace('.',',')+' %';let interval='1h',daily=[],selected='defensiv',lastAnalysis=null,activeCoin='SOL',chartType='line',chartData=[],tvChart=null,tvSeries=null,emaSeries={},volumeSeries=null,rsiChart=null,rsiSeries=null,rsiSmaSeries=null,rsiGuideSeries=[],rsiResizeObserver=null,rsiScaleInitialized=false,analysisRsiChart=null,analysisRsiResizeObserver=null,analysisRsiSeries=null,analysisSmaSeries=null,analysisRsiGuides=[],analysisRsiInterval='1h',chartSyncing=false,indicatorState={ema20:true,ema50:true,ema200:true,volume:true},chartNeedsFit=true,tvResizeObserver=null;
async function api(path){let r=await fetch(API+path,{cache:'no-store'});if(!r.ok)throw Error('Binance HTTP '+r.status);return r.json()}
function ema(a,p){if(a.length<p)return null;let v=a.slice(0,p).reduce((x,y)=>x+y,0)/p,k=2/(p+1);for(let i=p;i<a.length;i++)v=a[i]*k+v*(1-k);return v}
function atr(c,p=14){if(c.length<p+1)return null;let tr=[];for(let i=1;i<c.length;i++)tr.push(Math.max(c[i].h-c[i].l,Math.abs(c[i].h-c[i-1].c),Math.abs(c[i].l-c[i-1].c)));return tr.slice(-p).reduce((a,b)=>a+b,0)/p}
function rsi(a,p=14){if(a.length<=p)return null;let g=0,l=0;for(let i=a.length-p;i<a.length;i++){let d=a[i]-a[i-1];if(d>0)g+=d;else l-=d}return l===0?100:100-100/(1+g/l)}
function candles(raw){return raw.map(x=>({t:x[0],o:+x[1],h:+x[2],l:+x[3],c:+x[4],v:+x[5]}))}
function initTradingViewChart(){
 const host=$('price-chart');
 if(tvChart||!host||!window.LightweightCharts)return;
 const L=window.LightweightCharts;
 tvChart=L.createChart(host,{
  width:Math.max(1,host.clientWidth),height:Math.max(1,host.clientHeight),autoSize:false,
  layout:{background:{type:'solid',color:'#06151d'},textColor:'#9bb5bf',fontFamily:'DM Sans, sans-serif',fontSize:9,attributionLogo:false},
  grid:{vertLines:{color:'rgba(18,57,67,.62)',style:2},horzLines:{color:'rgba(23,67,76,.72)',style:2}},
  rightPriceScale:{visible:true,borderColor:'#24515a',autoScale:true,entireTextOnly:false,alignLabels:false,minimumWidth:48,scaleMargins:{top:.12,bottom:.12}},
  timeScale:{visible:true,borderColor:'#24515a',timeVisible:true,secondsVisible:false,rightOffset:1,barSpacing:7,minBarSpacing:2},
  crosshair:{mode:L.CrosshairMode.Normal,vertLine:{color:'#20e6cf',width:1,style:2,labelBackgroundColor:'#0c5557'},horzLine:{color:'#20e6cf',width:1,style:2,labelBackgroundColor:'#0c5557'}},
  handleScroll:{mouseWheel:true,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},
  handleScale:{axisPressedMouseMove:{time:true,price:true},mouseWheel:true,pinch:true},
  kineticScroll:{mouse:true,touch:true},
  localization:{locale:'de-DE',priceFormatter:price=>Number(price).toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})}
 });
 const stage=$('chart-stage');
 const resizeChart=()=>{
  if(tvChart&&stage&&stage.clientWidth>0&&stage.clientHeight>0){
   tvChart.resize(stage.clientWidth,stage.clientHeight);
  }
 };
 if(typeof ResizeObserver!=='undefined'&&stage){const chartResizeObserver=new ResizeObserver(()=>resizeChart());chartResizeObserver.observe(stage);host._leoChartResizeObserver=chartResizeObserver;}
 window.addEventListener('orientationchange',()=>requestAnimationFrame(resizeChart),{passive:true});
 requestAnimationFrame(resizeChart);
 const priceTouch= document.createElement('div');
 priceTouch.className='leo-price-scale-touch';
 priceTouch.setAttribute('aria-label','Preisachse vertikal zoomen');
 priceTouch.setAttribute('role','slider');
 priceTouch.setAttribute('aria-orientation','vertical');
 host.appendChild(priceTouch);
 let priceGesture=null;
 priceTouch.addEventListener('pointerdown',event=>{
  if(event.pointerType!=='touch'||!tvChart)return;
  const range=tvChart.priceScale('right').getVisibleRange();
  if(!range)return;
  event.preventDefault();
  priceGesture={pointerId:event.pointerId,startY:event.clientY,from:range.from,to:range.to};
  try{priceTouch.setPointerCapture(event.pointerId)}catch(e){}
 });
 priceTouch.addEventListener('pointermove',event=>{
  if(!priceGesture||priceGesture.pointerId!==event.pointerId||!tvChart)return;
  event.preventDefault();
  const startSpan=priceGesture.to-priceGesture.from;
  const span=Math.max(.0000001,startSpan*Math.exp((event.clientY-priceGesture.startY)*.012));
  const center=(priceGesture.from+priceGesture.to)/2,half=span/2;
  tvChart.priceScale('right').setVisibleRange({from:center-half,to:center+half});
 });
 const endPriceGesture=event=>{if(priceGesture&&priceGesture.pointerId===event.pointerId)priceGesture=null;};
 priceTouch.addEventListener('pointerup',endPriceGesture);
 priceTouch.addEventListener('pointercancel',endPriceGesture);
 $('price-chart').classList.add('tradingview-active');
}
function movingAverageSeries(candles,period){
 let result=[],value=null,k=2/(period+1);
 for(let i=0;i<candles.length;i++){
  const close=candles[i].c;
  if(i===period-1)value=candles.slice(0,period).reduce((sum,c)=>sum+c.c,0)/period;
  else if(i>=period)value=close*k+value*(1-k);
  if(i>=period-1)result.push({time:Math.floor(candles[i].t/1000),value});
 }
 return result;
}
function movingAverageSeries(candles,period){
 const out=[];if(candles.length<period)return out;
 const k=2/(period+1);let value=candles.slice(0,period).reduce((sum,c)=>sum+c.c,0)/period;
 out.push({time:Math.floor(candles[period-1].t/1000),value});
 for(let i=period;i<candles.length;i++){value=candles[i].c*k+value*(1-k);out.push({time:Math.floor(candles[i].t/1000),value});}
 return out;
}
function draw(raw){
 if(!Array.isArray(raw)||raw.length<2)throw Error('Zu wenige Kursdaten für den Chart');
 chartData=candles(raw);
 initTradingViewChart();
 if(!tvChart)throw Error('TradingView Chartbibliothek konnte nicht geladen werden');
 const data=chartData.map(c=>({time:Math.floor(c.t/1000),open:c.o,high:c.h,low:c.l,close:c.c,value:c.c}));
 const wantsLine=chartType==='line';
 const currentIsLine=tvSeries&&tvSeries._leoType==='line';
 if(!tvSeries||wantsLine!==currentIsLine){
  if(tvSeries){try{tvChart.removeSeries(tvSeries)}catch(e){}tvSeries=null;}
  tvSeries=tvChart.addSeries(wantsLine?window.LightweightCharts.AreaSeries:window.LightweightCharts.CandlestickSeries,wantsLine?{
   lineColor:'#20e6cf',topColor:'rgba(32,230,207,.28)',bottomColor:'rgba(32,230,207,0)',lineWidth:2,
   priceFormat:{type:'price',precision:2,minMove:0.01},priceLineVisible:true,lastValueVisible:true,crosshairMarkerVisible:true
  }:{
   upColor:'#28e0b0',downColor:'#ff7185',borderUpColor:'#28e0b0',borderDownColor:'#ff7185',wickUpColor:'#28e0b0',wickDownColor:'#ff7185',
   priceFormat:{type:'price',precision:2,minMove:0.01},priceLineVisible:true,lastValueVisible:true
  });
  tvSeries._leoType=chartType;
 }
 tvSeries.setData(wantsLine?data.map(c=>({time:c.time,value:c.close})):data.map(({time,open,high,low,close})=>({time,open,high,low,close})));
 if(chartNeedsFit){tvChart.timeScale().fitContent();tvChart.priceScale('right').applyOptions({autoScale:true});chartNeedsFit=false;}
 tvChart.priceScale('right').applyOptions({autoScale:false});
 $('chart-label').textContent=activeCoin+' / USDT · '+interval.toUpperCase().replace('1D','1T');
 const emaConfig=[['ema20',20,'#20e6cf'],['ema50',50,'#f4c65e'],['ema200',200,'#a98aff']];
 emaConfig.forEach(([key,period,color])=>{
  try{
   const values=movingAverageSeries(chartData,period);if(!values.length)return;
   if(!emaSeries[key])emaSeries[key]=tvChart.addSeries(window.LightweightCharts.LineSeries,{color,lineWidth:1,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,visible:indicatorState[key]});
   emaSeries[key].setData(values);
  }catch(error){console.warn('EMA '+period+' konnte nicht aktualisiert werden',error);}
 });
 if(indicatorState.volume){
  try{
   if(!volumeSeries)volumeSeries=tvChart.addSeries(window.LightweightCharts.HistogramSeries,{priceScaleId:'leo-volume',priceFormat:{type:'volume'},base:0,lastValueVisible:false,priceLineVisible:false});
   tvChart.priceScale('leo-volume').applyOptions({scaleMargins:{top:.82,bottom:0},visible:false});
   volumeSeries.setData(chartData.map(c=>({time:Math.floor(c.t/1000),value:c.v,color:c.c>=c.o?'rgba(40,224,176,.68)':'rgba(255,113,133,.68)'})));
  }catch(error){console.warn('Volume konnte nicht aktualisiert werden',error);}
 }else if(volumeSeries){try{tvChart.removeSeries(volumeSeries)}catch(e){}volumeSeries=null;}
}
function calculateRsiSeries(candles,period=14){
 if(candles.length<=period)return [];
 const out=[];let gain=0,loss=0;
 for(let i=1;i<=period;i++){const change=candles[i].c-candles[i-1].c;if(change>0)gain+=change;else loss-=change;}
 let avgGain=gain/period,avgLoss=loss/period;
 const value=()=>avgLoss===0?100:100-(100/(1+avgGain/avgLoss));
 out.push({time:Math.floor(candles[period].t/1000),value:value()});
 for(let i=period+1;i<candles.length;i++){
  const change=candles[i].c-candles[i-1].c;
  avgGain=(avgGain*(period-1)+Math.max(change,0))/period;
  avgLoss=(avgLoss*(period-1)+Math.max(-change,0))/period;
  out.push({time:Math.floor(candles[i].t/1000),value:value()});
 }
 return out;
}

function calculateCustomRsiSma(cs,period=10,smooth=14){
 const src=cs.map(c=>(c.h+c.l+c.c+c.c)/4);if(src.length<=period+smooth)return null;
 const values=Array(src.length).fill(null);let gain=0,loss=0;
 for(let i=1;i<=period;i++){const d=src[i]-src[i-1];if(d>0)gain+=d;else loss-=d;}
 let avgGain=gain/period,avgLoss=loss/period;
 const value=()=>avgLoss===0?100:avgGain===0?0:100-(100/(1+avgGain/avgLoss));
 values[period]=value();
 for(let i=period+1;i<src.length;i++){const d=src[i]-src[i-1];avgGain=(avgGain*(period-1)+Math.max(d,0))/period;avgLoss=(avgLoss*(period-1)+Math.max(-d,0))/period;values[i]=value();}
 const smoothed=Array(src.length).fill(null);
 for(let i=period+smooth-1;i<src.length;i++){const w=values.slice(i-smooth+1,i+1);if(w.every(v=>v!==null))smoothed[i]=w.reduce((a,b)=>a+b,0)/smooth;}
 let crossUpIndex=-1,crossDownIndex=-1;
 for(let i=1;i<values.length;i++){
  if(values[i]==null||smoothed[i]==null||values[i-1]==null||smoothed[i-1]==null)continue;
  if(values[i-1]<=smoothed[i-1]&&values[i]>smoothed[i])crossUpIndex=i;
  if(values[i-1]>=smoothed[i-1]&&values[i]<smoothed[i])crossDownIndex=i;
 }
 const i=values.length-1;return {rsi:values[i],sma:smoothed[i],crossUpIndex,crossDownIndex,index:i,values,smoothed};
}
function renderBuyGauge(hourCandles,quarterCandles){
 // Nur abgeschlossene Kerzen bewerten: keine flackernden Intrabar-Signale.
 const h=calculateCustomRsiSma(hourCandles.slice(0,-1),10,14),m=calculateCustomRsiSma(quarterCandles.slice(0,-1),10,14);
 const needle=$('buy-gauge-needle');
 if(!h||!m||h.rsi==null||h.sma==null||m.rsi==null||m.sma==null)return;
 const hi=h.values.length-1,mi=m.values.length-1;
 const hourCrossDown=hi>0&&h.values[hi-1]!=null&&h.smoothed[hi-1]!=null&&h.values[hi-1]>=h.smoothed[hi-1]&&h.values[hi]<h.smoothed[hi];
 const hourCrossUp=hi>0&&h.values[hi-1]!=null&&h.smoothed[hi-1]!=null&&h.values[hi-1]<=h.smoothed[hi-1]&&h.values[hi]>h.smoothed[hi];
 const quarterCrossDown=mi>0&&m.values[mi-1]!=null&&m.smoothed[mi-1]!=null&&m.values[mi-1]>=m.smoothed[mi-1]&&m.values[mi]<m.smoothed[mi];
 const sellByHour=hourCrossDown;
 const sellByOverbought=h.rsi>70&&quarterCrossDown;
 const buyReady=hourCrossUp;
 const clamp=v=>Math.max(0,Math.min(1,v));
 let angle=0,phase='ABWARTEN';
 if(h.rsi<=h.sma){
  // Kaufseite bleibt ausschließlich an RSI 1H gekoppelt.
  const distance=h.sma-h.rsi;
  angle=90+120*clamp(distance/10);
  phase=distance===0?'BUY-KREUZ · RSI AN SMA':'RSI 1H UNTER SMA · KAUFSEITE';
 }else{
  // Verkaufsseite: gleiche Zeigerbewegung, Datenquelle wechselt bei RSI 1H > 70.
  const useQuarter=h.rsi>70;
  const source=useQuarter?m:h;
  const distance=Math.max(0,source.rsi-source.sma);
  // Verkaufsseite nach den festgelegten Stützpunkten:
  // D=10 -> 1 Uhr (30°), D=5 -> 11 Uhr (-30°),
  // D=1,5 -> 9:30 Uhr (-75°), D=0 -> 9 Uhr (-90°).
  // Zwischen den Punkten wird jeweils linear interpoliert.
  const sellPoints=[{d:0,a:-90},{d:1.5,a:-75},{d:5,a:-30},{d:10,a:30}];
  const d= Math.min(10,distance);
  let segment=sellPoints.length-2;
  for(let i=0;i<sellPoints.length-1;i++){if(d<=sellPoints[i+1].d){segment=i;break;}}
  const p0=sellPoints[segment],p1=sellPoints[segment+1];
  const t=(d-p0.d)/(p1.d-p0.d);
  angle=p0.a+(p1.a-p0.a)*t;
  phase=useQuarter?'RSI 1H > 70 · ZEIGER FOLGT 15M':'RSI 1H ÜBER SMA · VERKAUFSSEITE';
 }
 const sellUsesQuarter=h.rsi>h.sma&&h.rsi>70;
 const sell1h=$('sell-source-1h'),sell15m=$('sell-source-15m');
 if(sell1h&&sell15m){
  sell1h.classList.toggle('active',!sellUsesQuarter);
  sell15m.classList.toggle('active',sellUsesQuarter);
  sell1h.setAttribute('aria-label',sellUsesQuarter?'1H inaktiv':'1H aktiv');
  sell15m.setAttribute('aria-label',sellUsesQuarter?'15 Minuten aktiv':'15 Minuten inaktiv');
 }
 needle.style.transform='translate(-50%,-50%) rotate('+angle.toFixed(1)+'deg)';
 needle.dataset.phase=phase;
}
function drawRsi(candles){
 const host=$('rsi-chart');if(!host||!window.LightweightCharts)return;
 const L=window.LightweightCharts;
 let scaleTouch=host.querySelector('.rsi-scale-touch');
 if(!scaleTouch){
  scaleTouch=document.createElement('div');
  scaleTouch.className='rsi-scale-touch';
  scaleTouch.setAttribute('aria-label','RSI-Skala vertikal zoomen: nach oben zum Vergrößern, nach unten zum Verkleinern');
  scaleTouch.setAttribute('role','slider');
  scaleTouch.setAttribute('aria-orientation','vertical');
  host.appendChild(scaleTouch);
  let scaleGesture=null;
  scaleTouch.addEventListener('pointerdown',event=>{
   if(event.pointerType!=='touch'||!rsiChart)return;
   const range=rsiChart.priceScale('right').getVisibleRange();
   if(!range)return;
   event.preventDefault();
   scaleGesture={pointerId:event.pointerId,startY:event.clientY,from:range.from,to:range.to};
   try{scaleTouch.setPointerCapture(event.pointerId)}catch(e){}
  });
  scaleTouch.addEventListener('pointermove',event=>{
   if(!scaleGesture||scaleGesture.pointerId!==event.pointerId||!rsiChart)return;
   event.preventDefault();
   const startSpan=scaleGesture.to-scaleGesture.from;
   const span=Math.max(5,Math.min(100,startSpan*Math.exp((event.clientY-scaleGesture.startY)*.012)));
   const center=(scaleGesture.from+scaleGesture.to)/2;
   const half=span/2;
   const boundedCenter=Math.max(half,Math.min(100-half,center));
   rsiChart.priceScale('right').setVisibleRange({from:boundedCenter-half,to:boundedCenter+half});
  });
  const endScaleGesture=event=>{
   if(!scaleGesture||scaleGesture.pointerId!==event.pointerId)return;
   scaleGesture=null;
  };
  scaleTouch.addEventListener('pointerup',endScaleGesture);
  scaleTouch.addEventListener('pointercancel',endScaleGesture);
 }
 if(!rsiChart){
  rsiChart=L.createChart(host,{
   width:Math.max(1,host.clientWidth),height:Math.max(1,host.clientHeight),autoSize:false,
   layout:{background:{type:'solid',color:'#06151d'},textColor:'#91aab5',fontFamily:'DM Sans, sans-serif',fontSize:9,attributionLogo:false},
   grid:{vertLines:{color:'rgba(18,57,67,.42)',style:2},horzLines:{color:'rgba(23,67,76,.55)',style:2}},
   rightPriceScale:{visible:true,borderColor:'#24515a',minimumWidth:48,autoScale:false,scaleMargins:{top:0,bottom:0}},
   timeScale:{visible:false,borderColor:'#24515a',timeVisible:false,secondsVisible:false,rightOffset:1,barSpacing:7,minBarSpacing:2},
   crosshair:{mode:L.CrosshairMode.Normal,vertLine:{color:'rgba(32,230,207,.5)',width:1,style:2},horzLine:{color:'rgba(32,230,207,.5)',width:1,style:2}},
   handleScroll:{mouseWheel:true,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},
   handleScale:{axisPressedMouseMove:false,mouseWheel:false,pinch:false}
  });
  if(typeof ResizeObserver!=='undefined'){
   rsiResizeObserver=new ResizeObserver(()=>{if(rsiChart&&host.clientWidth&&host.clientHeight)rsiChart.resize(host.clientWidth,host.clientHeight)});
   rsiResizeObserver.observe(host);
  }
 }
 const calc=calculateCustomRsiSma(candles,10,14);if(!calc)return;
 const data=[],smaData=[];calc.values.forEach((v,i)=>{const time=Math.floor(candles[i].t/1000);if(v!==null)data.push({time,value:v});if(calc.smoothed[i]!==null)smaData.push({time,value:calc.smoothed[i]})});
 if(rsiSeries){try{rsiChart.removeSeries(rsiSeries)}catch(e){}rsiSeries=null;}
 if(rsiSmaSeries){try{rsiChart.removeSeries(rsiSmaSeries)}catch(e){}rsiSmaSeries=null;}
 rsiGuideSeries.forEach(line=>{try{rsiChart.removeSeries(line)}catch(e){}});rsiGuideSeries=[];
 rsiSeries=rsiChart.addSeries(L.LineSeries,{color:'#20e6cf',lineWidth:2,priceLineVisible:false,lastValueVisible:true,crosshairMarkerVisible:false,priceFormat:{type:'price',precision:1,minMove:.1}});
 rsiSmaSeries=rsiChart.addSeries(L.LineSeries,{color:'#e5b85c',lineWidth:1,priceLineVisible:false,lastValueVisible:true,crosshairMarkerVisible:false,priceFormat:{type:'price',precision:1,minMove:.1}});
 rsiSeries.setData(data);rsiSmaSeries.setData(smaData);
 if(!rsiScaleInitialized){
  rsiChart.priceScale('right').setAutoScale(false);
  rsiChart.priceScale('right').setVisibleRange({from:0,to:100});
  rsiScaleInitialized=true;
 }
 [30,70].forEach(level=>{
  const line=rsiChart.addSeries(L.LineSeries,{color:'rgba(145,170,181,.55)',lineWidth:1,lineStyle:L.LineStyle.Dashed,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});
  line.setData(candles.map(c=>({time:Math.floor(c.t/1000),value:level})));rsiGuideSeries.push(line);
 });
 rsiChart.timeScale().fitContent();
 if(tvChart&&tvChart.timeScale){
  // Synchronize by actual timestamps, not logical bar indexes: RSI starts later
  // because its first values require the lookback period. This removes the
  // horizontal offset while leaving both vertical price scales independent.
  const mainTimeScale=tvChart.timeScale(),rsiTimeScale=rsiChart.timeScale();
  // Both charts use the same candle timestamps (the RSI guide series spans the full candle set),
  // so synchronize the visible logical range. This preserves the same right-side whitespace too.
  const mainLogicalRange=mainTimeScale.getVisibleLogicalRange();
  if(mainLogicalRange)try{rsiTimeScale.setVisibleLogicalRange(mainLogicalRange)}catch(e){}
  if(!window.leoTimeRangeSyncBound){
   const syncLogicalRange=range=>{
    if(!range||window.leoTimeRangeSyncing)return;
    window.leoTimeRangeSyncing=true;
    try{rsiTimeScale.setVisibleLogicalRange(range)}catch(e){}
    window.leoTimeRangeSyncing=false;
   };
   mainTimeScale.subscribeVisibleLogicalRangeChange(syncLogicalRange);
   window.leoTimeRangeSyncBound=true;
  }
 }
}
function renderAnalysis(hourCandles,quarterCandles){
 // Anzeige verwendet exakt dieselbe RSI10/SMA14-Berechnung wie die Strategie,
 // jeweils auf der letzten vollständig abgeschlossenen Kerze.
 const h=calculateCustomRsiSma(hourCandles.slice(0,-1),10,14),m=calculateCustomRsiSma(quarterCandles.slice(0,-1),10,14);
 if(!h||!m)return;
 const hi=h.values.length-1,mi=m.values.length-1;const crossUp=data=>{const i=data.values.length-1;return i>0&&data.values[i-1]!=null&&data.smoothed[i-1]!=null&&data.values[i]!=null&&data.smoothed[i]!=null&&data.values[i-1]<=data.smoothed[i-1]&&data.values[i]>data.smoothed[i];};const crossDown=data=>{const i=data.values.length-1;return i>0&&data.values[i-1]!=null&&data.smoothed[i-1]!=null&&data.values[i]!=null&&data.smoothed[i]!=null&&data.values[i-1]>=data.smoothed[i-1]&&data.values[i]<data.smoothed[i];};const buyOk=crossUp(h),sellHourActive=h.rsi>70,sellHourOk=crossDown(h),sellQuarterOk=sellHourActive&&crossDown(m);
 const value=n=>Number(n).toFixed(2).replace('.',',');
 const row=(id,actual,condition,state)=>{const el=$(id);if(!el)return;el.querySelector('[data-value]').textContent=actual;el.querySelector('[data-condition]').textContent=condition;const s=el.querySelector('[data-result]');if(!s)return;if(state===null){s.textContent='';s.className='strategy-check-result informational';}else{s.textContent=state?'Erfüllt':'Nicht erfüllt';s.className='strategy-check-result '+(state?'fulfilled':'unfulfilled');}};
 row('check-buy-rsi',value(h.rsi),'RSI 1H kreuzt SMA 14 aufwärts',buyOk);row('check-buy-sma',value(h.sma),'Referenzwert',null);
 row('check-sell1-rsi',value(h.rsi),'RSI 1H kreuzt SMA 14 abwärts',sellHourOk);row('check-sell1-sma',value(h.sma),'Referenzwert',null);
 row('check-sell2-rsi1h',value(h.rsi),'Trigger > 70',sellHourActive);row('check-sell2-rsi15',value(m.rsi),'RSI 15M kreuzt SMA 14 abwärts',sellQuarterOk);row('check-sell2-sma15',value(m.sma),'Referenzwert',null);const stopActive=!!paper.position,stop=stopActive?paper.position.entryPrice*(1-PAPER_STOP_LOSS):null,stopTriggered=stopActive&&Number.isFinite(paperLastPrice)&&paperLastPrice>0&&paperLastPrice<=stop;row('check-sell3-stop',stopActive?value(stop):'—',stopActive?'Kurs '+value(paperLastPrice)+' € ≤ Stop-Preis':'Kein offener Trade',stopActive?stopTriggered:null);
 const stamp=$('analysis-data-time');if(stamp)stamp.textContent='Letzte abgeschlossene Kerze · '+new Date(hourCandles.at(-2).t).toLocaleString('de-DE');
}

const coins={SOL:{name:'Solana',symbol:'SOLUSDT',logo:'./assets/LEO_SOL_Solana.png'},BTC:{name:'Bitcoin',symbol:'BTCUSDT',logo:'./assets/LEO_BTC_Bitcoin.png'},LINK:{name:'Chainlink',symbol:'LINKUSDT',logo:'./assets/LEO_LINK_Chainlink.png'},SUI:{name:'Sui',symbol:'SUIUSDT',logo:'./assets/LEO_SUI_Sui.png'}};
function updateGreeting(){const now=new Date();const days=['SONNTAG','MONTAG','DIENSTAG','MITTWOCH','DONNERSTAG','FREITAG','SAMSTAG'];const hour=now.getHours();const greeting=hour<11?'Guten Morgen':hour<18?'Guten Tag':'Guten Abend';const clock=now.toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'});const day=$('market-date-label');const title=$('greeting-title');if(day)day.textContent=days[now.getDay()]+' · '+clock;if(title)title.innerHTML=greeting+'<span>.</span>'}
updateGreeting();setInterval(updateGreeting,10000);
/* LEO Paper Trading – All-in SOL, RSI 10 / SMA 14, abgeschlossene Kerzen */
const PAPER_KEY='leo-paper-portfolio-v123',PAPER_START=2000,PAPER_FEE=.001,PAPER_STOP_LOSS=.02;
function loadPaper(){try{const saved=JSON.parse(localStorage.getItem(PAPER_KEY));if(saved&&saved.version===1)return saved}catch(e){console.warn('Paper-Depot konnte nicht geladen werden',e)}return {version:1,initial:PAPER_START,cash:PAPER_START,position:null,trades:[],realized:0,lastSignalKey:null,startedAt:Date.now()}}
let paper=loadPaper(),paperLastPrice=0;
const DEPOT_SOURCE_KEY='leo-depot-data-sources-v175';let depotSources={depot1:'gate',depot2:'binance'};
try{const savedSources=JSON.parse(localStorage.getItem(DEPOT_SOURCE_KEY)||'null');if(savedSources)depotSources={...depotSources,...savedSources}}catch(e){}
function saveDepotSources(){try{localStorage.setItem(DEPOT_SOURCE_KEY,JSON.stringify(depotSources))}catch(e){}}
function sourceName(s){return s==='gate'?'Gate.io Spot':'Binance Spot'}
async function sourceTicker(s){if(s==='gate'){const x=await gateApi('/spot/tickers?currency_pair=SOL_USDT');return Number(x[0].last)}return Number((await api('/ticker/price?symbol=SOLUSDT')).price)}
async function sourceCandles(s,i,l=300){return s==='gate'?gateCandlesToBinance(await gateApi('/spot/candlesticks?currency_pair=SOL_USDT&interval='+i+'&limit='+l)):api('/klines?symbol=SOLUSDT&interval='+i+'&limit='+l)}
function updateSourceLabels(){if($('paper-source-label'))$('paper-source-label').textContent=sourceName(depotSources.depot1)+' · LIVE';if($('paper2-source-label'))$('paper2-source-label').textContent=sourceName(depotSources.depot2)+' · LIVE'}
function bindDepotSource(id,key){const el=$(id);if(!el)return;el.value=depotSources[key];el.addEventListener('change',()=>{const old=depotSources[key],next=el.value;if(old===next)return;const used=key==='depot1'?(paper.trades.length||paper.position):(paper2.trades.length||paper2.position);if(used&&!confirm('Datenquelle wechseln? Die vorhandene Trade-Historie bleibt bestehen und enthält danach Trades aus verschiedenen Börsen. Für einen sauberen Vergleich bitte das Depot anschließend zurücksetzen.')){el.value=old;return;}depotSources[key]=next;saveDepotSources();updateSourceLabels();const status=$(key==='depot1'?'paper-status':'paper2-status');if(status)status.textContent='Datenquelle geändert: '+sourceName(next);refresh()})}

function savePaper(){try{localStorage.setItem(PAPER_KEY,JSON.stringify(paper))}catch(e){console.error('Paper-Depot konnte nicht gespeichert werden',e);$('paper-status').textContent='Speicherfehler – Browser-Speicher prüfen.'}}
function euro(n){return Number(n||0).toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})+' €'}
function paperSignal(hourCandles,quarterCandles){
 const hc=hourCandles.slice(0,-1),qc=quarterCandles.slice(0,-1);
 const h=calculateCustomRsiSma(hc,10,14),m=calculateCustomRsiSma(qc,10,14);
 if(!h||!m)return null;
 const crossAt=(data,index,direction)=>{
  if(index<1)return false;
  const r=data.values,s=data.smoothed;
  if(r[index]==null||s[index]==null||r[index-1]==null||s[index-1]==null)return false;
  return direction==='up'?r[index-1]<=s[index-1]&&r[index]>s[index]:r[index-1]>=s[index-1]&&r[index]<s[index];
 };
 return {hour:h,quarter:m,hourClosed:hc,quarterClosed:qc,crossAt};
}
function executePaperSignal(signal,price,executionTime=Date.now()){
 if(!signal||!signal.side||!Number.isFinite(price)||price<=0)return;
 const meta={signalTime:Number(signal.signalTime)||executionTime,signalPrice:Number(signal.signalPrice)||price};
 if(signal.side==='BUY'&&!paper.position&&paper.cash>0){
  const cashSpent=paper.cash,fee=cashSpent*PAPER_FEE,execution=price,quantity=(cashSpent-fee)/execution;
  paper.position={quantity,entryPrice:execution,costBasis:cashSpent,entryTime:executionTime,signalTime:meta.signalTime};
  paper.cash=0;paper.trades.unshift({side:'BUY',time:executionTime,price:execution,quantity,fee,reason:signal.reason,pnl:null,...meta});
  $('paper-status').textContent='SOL gekauft · gesamtes Guthaben investiert';
 }else if(signal.side==='SELL'&&paper.position){
  const pos=paper.position,execution=price,gross=pos.quantity*execution,fee=gross*PAPER_FEE,net=gross-fee,pnl=net-pos.costBasis;
  paper.cash=net;paper.realized+=pnl;paper.position=null;
  paper.trades.unshift({side:'SELL',time:executionTime,price:execution,quantity:pos.quantity,fee,reason:signal.reason,pnl,...meta});
  $('paper-status').textContent='SOL vollständig verkauft · '+(pnl>=0?'Gewinn ':'Verlust ')+euro(pnl);
 }else $('paper-status').textContent=paper.position?'Position halten · kein Verkaufssignal':'Keine Position · warte auf Kaufsignal';
 savePaper();renderPaper(price);
}
function intrahourHourlyRsi(hourCandles,quarterCandles,quarterIndex){
 const q=quarterCandles[quarterIndex],hourStart=Math.floor(q.t/3600000)*3600000,checkpoint=q.t+900000;
 const previous=hourCandles.filter(c=>c.t<hourStart&&c.t+3600000<=checkpoint).sort((a,b)=>a.t-b.t);
 const parts=quarterCandles.filter(c=>Math.floor(c.t/3600000)*3600000===hourStart&&c.t<=q.t);
 if(!parts.length)return null;
 const partial={t:hourStart,o:parts[0].o,h:Math.max(...parts.map(c=>c.h)),l:Math.min(...parts.map(c=>c.l)),c:parts.at(-1).c,v:parts.reduce((s,c)=>s+(c.v||0),0)};
 return calculateCustomRsiSma([...previous,partial],10,14);
}
function processPaperSignal(hourCandles,quarterCandles,price,executionCandles=[]){
 if(activeCoin!=='SOL')return;
 const state=paperSignal(hourCandles,quarterCandles);if(!state)return;
 const {hour,hourClosed,quarterClosed,crossAt}=state;
 if(paper.position){
  const stopPrice=paper.position.entryPrice*(1-PAPER_STOP_LOSS);
  if(price<=stopPrice){
   executePaperSignal({side:'SELL',reason:'Notfall-Stop-Loss −2,00 %'},price);
   paper.lastProcessedHourTime=hourClosed.at(-1)?.t||paper.lastProcessedHourTime;
   paper.lastProcessedQuarterTime=quarterClosed.at(-1)?.t||paper.lastProcessedQuarterTime;
   paper.lastProcessedSell15mTime=quarterClosed.at(-1)?.t||paper.lastProcessedSell15mTime;
   savePaper();return;
  }
 }
 const lastHour=hourClosed.at(-1)?.t,lastQuarter=quarterClosed.at(-1)?.t;
 if(!Number.isFinite(lastHour)||!Number.isFinite(lastQuarter))return;
 const firstRun=!Number.isFinite(paper.lastProcessedHourTime)||!Number.isFinite(paper.lastProcessedQuarterTime);
 if(firstRun){
  paper.lastProcessedHourTime=lastHour;
  paper.lastProcessedQuarterTime=lastQuarter;
 }
 let signal=null;
 // Approximate the developing hourly RSI at each completed 15M checkpoint.
 const intrahourCursor=Number.isFinite(paper.lastProcessedIntrahour15mTime)?paper.lastProcessedIntrahour15mTime:(Number(paper.lastProcessedQuarterTime)||lastQuarter);
 if(!firstRun){
  for(let i=0;i<quarterClosed.length;i++){
   const q=quarterClosed[i];if(q.t<=intrahourCursor)continue;
   const h=intrahourHourlyRsi(hourCandles,quarterClosed,i);if(!h)continue;
   const k=h.values.length-1,up=crossAt(h,k,'up'),down=crossAt(h,k,'down');
   if(up||down){
    const next=quarterClosed[i+1],side=up?'BUY':'SELL';
    signal={side,reason:(up?'RSI 1H kreuzt SMA 14 aufwärts':'Auslöser 1 · RSI 1H kreuzt SMA 14 abwärts')+' · Intrastunden-Prüfung 15M · Ausführung nächster 15M-Schluss',signalTime:q.t+900000,signalPrice:q.c,executeAt:next?next.t+900000:q.t+1800000};
    break;
   }
  }
 }
 paper.lastProcessedIntrahour15mTime=lastQuarter;
 // Trigger 2 has its OWN cursor. Do not advance it while 1H RSI is <=70,
 // otherwise a 15M cross can be consumed before the 1H filter becomes true.
 if(!signal&&hour.rsi>70&&quarterClosed.length>=2){
  let quarterStart;
  if(Number.isFinite(paper.lastProcessedSell15mTime)){
   quarterStart=quarterClosed.findIndex(c=>c.t>paper.lastProcessedSell15mTime);
   if(quarterStart<0)quarterStart=quarterClosed.length;
  }else{
   // Existing saved depots have no independent cursor: inspect the latest hour
   // of closed 15M candles once to recover a recent cross that was previously skipped.
   quarterStart=Math.max(1,quarterClosed.length-4);
  }
  for(let i=Math.max(1,quarterStart);i<quarterClosed.length;i++){
   const m=calculateCustomRsiSma(quarterClosed.slice(0,i+1),10,14);
   if(m&&crossAt(m,m.values.length-1,'down')){
    signal={side:'SELL',reason:'Auslöser 2 · RSI 1H > 70 und RSI 15M kreuzt SMA 14 abwärts',time:quarterClosed[i].t};
    break;
   }
  }
  paper.lastProcessedSell15mTime=lastQuarter;
 }
 paper.lastProcessedHourTime=lastHour;
 paper.lastProcessedQuarterTime=lastQuarter;
 const pending=paper.pendingExecutionSignal;
 if(pending&&!Number.isFinite(pending.executeAt)){delete paper.pendingExecutionSignal;}
 if(pending&&Number.isFinite(pending.executeAt)&&quarterClosed.length){
  const q=quarterClosed.find(c=>c.t+900000>=pending.executeAt);
  if(q&&((pending.side==='BUY'&&!paper.position)||(pending.side==='SELL'&&paper.position))){
   delete paper.pendingExecutionSignal;executePaperSignal(pending,q.c,q.t+900000);
  }
 }
 if(signal&&((signal.side==='BUY'&&!paper.position)||(signal.side==='SELL'&&paper.position))){
  const q=quarterClosed.find(c=>c.t+900000>=signal.executeAt);
  if(q)executePaperSignal(signal,q.c,q.t+900000);
  else{paper.pendingExecutionSignal=signal;savePaper();$('paper-status').textContent='1H-Kreuzung erkannt · warte auf Schluss der nächsten 15M-Kerze';}
 }else if(!pending){savePaper();renderPaper(price);}
}
function renderPaper(price=paperLastPrice){
 if(Number.isFinite(price)&&price>0)paperLastPrice=price;
 const p=paper.position,positionValue=p? p.quantity*paperLastPrice:0,equity=paper.cash+positionValue,pnl=equity-paper.initial,percent=paper.initial?pnl/paper.initial*100:0;
 if(!$('paper-equity'))return;
 $('paper-equity').textContent=euro(equity);$('paper-total-pnl').textContent=(pnl>=0?'+':'')+euro(pnl)+' · '+(percent>=0?'+':'')+percent.toFixed(2).replace('.',',')+' %';
 $('paper-total-pnl').className='portfolio-pnl '+(pnl>=0?'positive':'negative');
 $('paper-cash').textContent=euro(paper.cash);$('paper-position').textContent=p?p.quantity.toFixed(6).replace('.',',')+' SOL':'0,000000 SOL';$('paper-position-value').textContent=euro(positionValue);$('paper-realized').textContent=(paper.realized>=0?'+':'')+euro(paper.realized);
 $('paper-position-detail').innerHTML=p?'<span>OFFENE POSITION · EINSTIEG '+euro(p.entryPrice)+'</span><b>'+p.quantity.toFixed(6).replace('.',',')+' SOL · Einsatz '+euro(p.costBasis)+'</b>':'<span>AKTUELLE POSITION</span><b>Keine offene Position</b>';
 $('paper-trades').innerHTML=paper.trades.length?paper.trades.slice(0,40).map(t=>'<div class="paper-trade"><div><b class="'+(t.side==='BUY'?'positive':'negative')+'">'+(t.side==='BUY'?'KAUF':'VERKAUF')+' · '+t.quantity.toFixed(6).replace('.',',')+' SOL</b><small>'+new Date(t.time).toLocaleString('de-DE')+' · '+t.reason+(t.signalTime&&t.signalTime!==t.time?' · Signal '+new Date(t.signalTime).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'}):'')+'</small></div><div><b>'+euro(t.price)+'</b><small>Gebühr '+euro(t.fee)+(t.pnl===null?'':' · P/L '+(t.pnl>=0?'+':'')+euro(t.pnl))+'</small></div></div>').join(''):'<p class="bt-status">Noch keine Trades. LEO wartet auf ein neues bestätigtes Signal.</p>';
}
async function fetchKlinesRange(symbol,interval,days){
 const end=Date.now(),start=end-days*86400000,all=[];let cursor=start;
 while(cursor<end){
  const batch=await api('/klines?symbol='+symbol+'&interval='+interval+'&limit=1000&startTime='+cursor+'&endTime='+end);
  if(!Array.isArray(batch)||!batch.length)break;
  all.push(...batch);const next=Number(batch[batch.length-1][0])+1;if(next<=cursor)break;cursor=next;
  if(batch.length<1000)break;
 }
 return all;
}
function buildBackfillSignals(hourRaw,quarterRaw,fiveRaw){
 const hours=candles(hourRaw).filter(c=>c.t+3600000<=Date.now());
  const quarters=candles(quarterRaw).filter(c=>c.t+900000<=Date.now());
  const five=candles(fiveRaw||[]).filter(c=>c.t+300000<=Date.now());
  const next5m=(closeTime,fallback)=>five.find(c=>c.t>=closeTime)??{t:closeTime,o:fallback};
 const events=[];
 const hData=calculateCustomRsiSma(hours,10,14),qData=calculateCustomRsiSma(quarters,10,14);
 if(!hData||!qData)return events;
 const cross=(d,i,dir)=>i>0&&d.values[i-1]!=null&&d.smoothed[i-1]!=null&&d.values[i]!=null&&d.smoothed[i]!=null&&(dir==='up'?d.values[i-1]<=d.smoothed[i-1]&&d.values[i]>d.smoothed[i]:d.values[i-1]>=d.smoothed[i-1]&&d.values[i]<d.smoothed[i]);
 // Sample the developing hourly RSI at each completed 15M checkpoint.
 // Execute at the CLOSE of the following 15M candle.
 for(let i=0;i<quarters.length-1;i++){
  const h=intrahourHourlyRsi(hours,quarters,i);if(!h)continue;
  const k=h.values.length-1,up=cross(h,k,'up'),down=cross(h,k,'down');if(!up&&!down)continue;
  const next=quarters[i+1],signalTime=quarters[i].t+900000,executionTime=next.t+900000;
  const side=up?'BUY':'SELL',reason=(up?'RSI 1H kreuzt SMA 14 aufwärts':'Auslöser 1 · RSI 1H kreuzt SMA 14 abwärts')+' · Intrastunden-Prüfung 15M · Ausführung nächster 15M-Schluss';
  events.push({key:'H1Q15:'+signalTime,side,time:executionTime,signalTime,signalPrice:quarters[i].c,price:next.c,reason});
 }
 for(let i=1;i<quarters.length;i++){
  const t=quarters[i].t+900000;
  const hi=hours.findIndex(c=>c.t+3600000>t)-1;
  if(hi<0||hData.values[hi]==null||hData.values[hi]<=70||!cross(qData,i,'down'))continue;
  const execution=next5m(t,quarters[i+1]?.o??quarters[i].c);events.push({key:'M15:'+t,side:'SELL',time:execution.t,price:execution.o,reason:'Auslöser 2 · RSI 1H > 70 und RSI 15M kreuzt SMA 14 abwärts · Ausführung nächstes 5M-Open'});
 }
 // Hourly low-water checks simulate the independent 2% emergency stop.
 for(let i=0;i<hours.length;i++)events.push({key:'STOPCHECK:'+hours[i].t,kind:'STOP_CHECK',time:hours[i].t+3600000,candleLow:hours[i].l});
 return events.sort((x,y)=>x.time-y.time||((x.kind==='STOP_CHECK'?0:x.side==='SELL'?1:2)-(y.kind==='STOP_CHECK'?0:y.side==='SELL'?1:2)));
}
async function reconcilePaperHistory(){
 const btn=$('paper-reconcile'),status=$('paper-reconcile-status');
 if(btn.disabled)return;btn.disabled=true;btn.textContent='DATEN WERDEN GELADEN …';
 try{
  const days=Number($('paper-reconcile-days').value||7);
  const source=depotSources.depot1;status.textContent='Lade '+days+' Tage '+sourceName(source)+'-Kerzen für SOL/USDT …';
   const [hRaw,qRaw,fiveRaw]=source==='gate'?await Promise.all([fetchGateKlinesRange('SOL_USDT','1h',days),fetchGateKlinesRange('SOL_USDT','15m',days),fetchGateKlinesRange('SOL_USDT','5m',days)]):await Promise.all([fetchKlinesRange('SOLUSDT','1h',days),fetchKlinesRange('SOLUSDT','15m',days),fetchKlinesRange('SOLUSDT','5m',days)]);
   const events=buildBackfillSignals(hRaw,qRaw,fiveRaw);
  if(!Array.isArray(paper.reconciledSignalKeys))paper.reconciledSignalKeys=[];
  const lastTradeTime=paper.trades.reduce((v,t)=>Math.max(v,Number(t.time)||0),0);
  let added=0,skipped=0,alreadyRecorded=0,withoutPosition=0,oldSignals=0;
  // Repair stale keys created by earlier reconciliation runs that marked a
  // signal consumed even though no matching trade was ever recorded.
  paper.reconciledSignalKeys=paper.reconciledSignalKeys.filter(key=>{
   const match=/^(H1|H1Q15|M15):(\d+)$/.exec(key);if(!match)return true;
   const time=Number(match[2]),side=match[1]==='H1'||match[1]==='H1Q15'?'':'SELL';
   if(time<=lastTradeTime)return true;
   const executed=paper.trades.some(t=>Number(t.signalTime||t.time)===time&&(side===''||t.side===side));
   return executed;
  });
  for(const signal of events){
   if(signal.kind==='STOP_CHECK'){
    if(paper.position&&signal.candleLow<=paper.position.entryPrice*(1-PAPER_STOP_LOSS)&&signal.time>lastTradeTime){
     const ok=executePaperSignal({side:'SELL',reason:'Auslöser 3 · Notfall-Stop-Loss −2,00 %'},Math.min(signal.candleLow,paper.position.entryPrice*(1-PAPER_STOP_LOSS)),signal.time);
     if(ok!==false)added++;
    }
    continue;
   }
   if(signal.time<=lastTradeTime){oldSignals++;continue;}
   if(paper.reconciledSignalKeys.includes(signal.key)){alreadyRecorded++;continue;}
   if(signal.side==='BUY'&&!paper.position&&paper.cash>0){
    executePaperSignal(signal,signal.price,signal.time);paper.reconciledSignalKeys.push(signal.key);added++;
   }else if(signal.side==='SELL'&&paper.position){
    executePaperSignal(signal,signal.price,signal.time);paper.reconciledSignalKeys.push(signal.key);added++;
   }else if(signal.side==='SELL'&&!paper.position){
    // Do not permanently consume a sell signal without an open position.
    withoutPosition++; 
   }else{
    paper.reconciledSignalKeys.push(signal.key);skipped++;
   }
  }
  paper.lastProcessedHourTime=Math.max(Number(paper.lastProcessedHourTime)||0,...candles(hRaw).map(c=>c.t));
  paper.lastProcessedQuarterTime=Math.max(Number(paper.lastProcessedQuarterTime)||0,...candles(qRaw).map(c=>c.t));
  paper.lastReconciledAt=Date.now();savePaper();renderPaper(paperLastPrice);
  status.textContent='Abgleich: '+added+' Trades nachgetragen · '+alreadyRecorded+' bereits verbucht · '+oldSignals+' vor letztem Trade · '+withoutPosition+' Verkaufssignale ohne offene Position · '+skipped+' sonstige übersprungen. Geprüft: '+events.length+' Signale · '+days+' Tage.';
  $('paper-status').textContent='Historischer Abgleich abgeschlossen · '+added+' Trades nachgetragen';
 }catch(error){status.textContent='Abgleich fehlgeschlagen: '+error.message;console.error('Paper history reconciliation',error);}
 finally{btn.disabled=false;btn.textContent='FEHLENDE TRADES NACHHOLEN';}
}
$('paper-reconcile').addEventListener('click',reconcilePaperHistory);
$('paper-reset').addEventListener('click',()=>{if(!confirm('Virtuelles Depot wirklich auf 2.000 € zurücksetzen und die Trade-Historie löschen?'))return;paper={version:1,initial:PAPER_START,cash:PAPER_START,position:null,trades:[],realized:0,lastSignalKey:null,startedAt:Date.now()};savePaper();$('paper-status').textContent='Depot zurückgesetzt · wartet auf neues Signal';renderPaper(paperLastPrice)});
renderPaper();

/* LEO Paper Trading – Depot 2: RSI 14 / SMA 14 + EMA 20 > EMA 50 auf 5 Minuten */
const PAPER2_KEY='leo-paper-portfolio-depot2-v159',PAPER2_START=2000,PAPER2_MARGIN=500,PAPER2_LEVERAGE=5,PAPER2_FEE=.00045;
function loadPaper2(){
 try{const saved=JSON.parse(localStorage.getItem(PAPER2_KEY));if(saved&&saved.version===1){
  if(saved.position&&!saved.position.leverage){const buy=saved.trades?.find(t=>t.side==='BUY'&&Math.abs((t.time||0)-(saved.position.entryTime||0))<1000);saved.position.leverage=1;saved.position.margin=Number(saved.position.costBasis)||0;saved.position.notional=saved.position.quantity*saved.position.entryPrice;saved.position.entryFee=Number(buy?.fee)||0;}
  saved.version=2;return saved;
 }if(saved&&saved.version===2)return saved;}catch(e){console.warn('Depot 2 konnte nicht geladen werden',e)}
 return {version:2,initial:PAPER2_START,cash:PAPER2_START,position:null,trades:[],realized:0,lastProcessedTime:null,reconciledSignalKeys:[],startedAt:Date.now()};
}
let paper2=loadPaper2(),paper2LastPrice=0;
function savePaper2(){try{localStorage.setItem(PAPER2_KEY,JSON.stringify(paper2))}catch(e){console.error('Depot 2 konnte nicht gespeichert werden',e);const el=$('paper2-status');if(el)el.textContent='Speicherfehler – Browser-Speicher prüfen.'}}
function paper2Execute(signal,price,time=Date.now()){
 if(!signal||!Number.isFinite(price)||price<=0)return false;
 if(signal.side==='BUY'&&!paper2.position){
  const margin=PAPER2_MARGIN,notional=margin*PAPER2_LEVERAGE,fee=notional*PAPER2_FEE;
  if(paper2.cash<margin+fee){const el=$('paper2-status');if(el)el.textContent='Nicht genügend Guthaben für 500 € Margin plus Kaufgebühr';return false;}
  const quantity=notional/price;paper2.cash-=margin+fee;
  paper2.position={quantity,entryPrice:price,costBasis:margin,margin,notional,leverage:PAPER2_LEVERAGE,entryFee:fee,entryTime:time};
  paper2.trades.unshift({side:'BUY',time,price,quantity,fee,margin,notional,leverage:PAPER2_LEVERAGE,reason:signal.reason,pnl:null});
  const el=$('paper2-status');if(el)el.textContent='SOL gekauft · 500 € Margin · 5x Hebel · Positionswert 2.500 €';
  savePaper2();renderPaper2(price);return true;
 }
 if(signal.side==='SELL'&&paper2.position){
  const pos=paper2.position,gross=pos.quantity*price,fee=gross*PAPER2_FEE,margin=Number(pos.margin??pos.costBasis)||0,entryFee=Number(pos.entryFee)||0;
  const grossPnl=pos.quantity*(price-pos.entryPrice),pnl=pos.leverage===1?gross-fee-pos.costBasis:grossPnl-entryFee-fee;
  paper2.cash+=margin+grossPnl-fee;paper2.realized+=pnl;paper2.position=null;
  paper2.trades.unshift({side:'SELL',time,price,quantity:pos.quantity,fee,margin,notional:pos.quantity*pos.entryPrice,leverage:pos.leverage||1,reason:signal.reason,pnl});
  const el=$('paper2-status');if(el)el.textContent='SOL vollständig verkauft · '+(pnl>=0?'Gewinn ':'Verlust ')+euro(pnl);
  savePaper2();renderPaper2(price);return true;
 }
 return false;
}
function paper2SignalAt(closed,index){
 const sample=closed.slice(0,index+1);
 if(sample.length<50)return null;
 const calc=calculateCustomRsiSma(sample,14,14);
 if(!calc)return null;
 const k=calc.values.length-1;
 if(k<1||calc.values[k]==null||calc.smoothed[k]==null||calc.values[k-1]==null||calc.smoothed[k-1]==null)return null;
 const up=calc.values[k-1]<=calc.smoothed[k-1]&&calc.values[k]>calc.smoothed[k];
 const down=calc.values[k-1]>=calc.smoothed[k-1]&&calc.values[k]<calc.smoothed[k];
 if(down)return {side:'SELL',reason:'RSI 14 kreuzt SMA 14 abwärts'};
 if(up){
  const closes=sample.map(c=>c.c),ema20=ema(closes,20),ema50=ema(closes,50),ema200=ema(closes,200);
  if(ema20!==null&&ema50!==null&&ema200!==null&&ema20>ema50&&ema50>ema200)return {side:'BUY',reason:'RSI 14 kreuzt SMA 14 aufwärts · EMA 20 > EMA 50 · Absicherung D: EMA 50 > EMA 200'};
 }
 return null;
}
function processPaper2Candles(fiveMinuteCandles,price,fromTime){
 const closed=fiveMinuteCandles.filter(c=>c.t+300000<=Date.now()).sort((a,b)=>a.t-b.t);
 if(closed.length<50)return 0;
 let processed=0;
 for(let i=0;i<closed.length;i++){
  const candle=closed[i],closeTime=candle.t+300000;
  if(Number.isFinite(fromTime)&&candle.t<=fromTime)continue;
  // Stop-Loss wird innerhalb jeder abgeschlossenen 5M-Kerze geprüft, nicht nur beim Refresh.
  if(paper2.position&&candle.l<=paper2.position.entryPrice*(1-PAPER_STOP_LOSS)){
   const stopPrice=paper2.position.entryPrice*(1-PAPER_STOP_LOSS);
   paper2Execute({side:'SELL',reason:'Notfall-Stop-Loss −2,00 %'},stopPrice,closeTime);
  }
  const signal=paper2SignalAt(closed,i);
  if(signal){
   if(signal.side==='BUY'&&!paper2.position)paper2Execute(signal,candle.c,closeTime);
   else if(signal.side==='SELL'&&paper2.position)paper2Execute(signal,candle.c,closeTime);
  }
  paper2.lastProcessedTime=candle.t;processed++;
 }
 // Live-Ticker-Stop als zusätzliche Absicherung zwischen den 5M-Schlusskursen.
 if(paper2.position&&Number.isFinite(price)&&price>0&&price<=paper2.position.entryPrice*(1-PAPER_STOP_LOSS)){
  paper2Execute({side:'SELL',reason:'Notfall-Stop-Loss −2,00 % · Live-Kurs'},price,Date.now());
 }
 if(processed){savePaper2();renderPaper2(price);}
 return processed;
}
function processPaper2Signal(fiveMinuteCandles,price){
 if(activeCoin!=='SOL'||!Array.isArray(fiveMinuteCandles)||fiveMinuteCandles.length<50)return;
 if(!Number.isFinite(paper2.lastProcessedTime)){
  const closed=fiveMinuteCandles.filter(c=>c.t+300000<=Date.now());
  if(!closed.length)return;
  paper2.lastProcessedTime=closed.at(-1).t;savePaper2();
  const el=$('paper2-status');if(el)el.textContent='Aktiv · überwacht jede neu abgeschlossene 5M-Kerze';
  renderPaper2(price);return;
 }
 const count=processPaper2Candles(fiveMinuteCandles,price,paper2.lastProcessedTime);
 if(!count){
  if(paper2.position&&price<=paper2.position.entryPrice*(1-PAPER_STOP_LOSS))
   paper2Execute({side:'SELL',reason:'Notfall-Stop-Loss −2,00 % · Live-Kurs'},price,Date.now());
  const el=$('paper2-status');if(el&& !paper2.position)el.textContent='Aktiv · wartet auf bestätigte 5M-Signale';
 }
}
function renderPaper2(price=paper2LastPrice){
 if(Number.isFinite(price)&&price>0)paper2LastPrice=price;
 const p=paper2.position,marketValue=p?p.quantity*paper2LastPrice:0,unrealized=p?p.quantity*(paper2LastPrice-p.entryPrice):0,value=p?(Number(p.margin??p.costBasis)||0)+unrealized:0,equity=paper2.cash+value,pnl=equity-paper2.initial,percent=paper2.initial?pnl/paper2.initial*100:0;
 if(!$('paper2-equity'))return;
 $('paper2-equity').textContent=euro(equity);$('paper2-total-pnl').textContent=(pnl>=0?'+':'')+euro(pnl)+' · '+(percent>=0?'+':'')+percent.toFixed(2).replace('.',',')+' %';
 $('paper2-total-pnl').className='portfolio-pnl '+(pnl>=0?'positive':'negative');
 $('paper2-cash').textContent=euro(paper2.cash);$('paper2-position').textContent=p?p.quantity.toFixed(6).replace('.',',')+' SOL':'0,000000 SOL';
 $('paper2-position-value').textContent=euro(marketValue);$('paper2-realized').textContent=(paper2.realized>=0?'+':'')+euro(paper2.realized);
 $('paper2-position-detail').innerHTML=p?'<span>OFFENE POSITION · EINSTIEG '+euro(p.entryPrice)+' · '+(p.leverage||1)+'x HEBEL</span><b>'+p.quantity.toFixed(6).replace('.',',')+' SOL · Margin '+euro(p.margin??p.costBasis)+' · Positionswert '+euro(p.notional??(p.quantity*p.entryPrice))+'</b>':'<span>AKTUELLE POSITION</span><b>Keine offene Position · nächster Einsatz 500 € / 5x</b>';
 $('paper2-trades').innerHTML=paper2.trades.length?paper2.trades.slice(0,40).map(t=>'<div class="paper-trade"><div><b class="'+(t.side==='BUY'?'positive':'negative')+'">'+(t.side==='BUY'?'KAUF':'VERKAUF')+' · '+t.quantity.toFixed(6).replace('.',',')+' SOL</b><small>'+new Date(t.time).toLocaleString('de-DE')+' · '+t.reason+'</small></div><div><b>'+euro(t.price)+'</b><small>Gebühr '+euro(t.fee)+(t.pnl===null?'':' · P/L '+(t.pnl>=0?'+':'')+euro(t.pnl))+'</small></div></div>').join(''):'<p class="bt-status">Noch keine Trades. Depot 2 wartet auf ein neues bestätigtes Signal.</p>';
}

function downloadPaper2File(filename,mime,content){
 const blob=new Blob([content],{type:mime}),url=URL.createObjectURL(blob),link=document.createElement('a');
 link.href=url;link.download=filename;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function exportPaper2JSON(){
 const payload={exportedAt:new Date().toISOString(),depot:'Depot 2',settings:{symbol:'SOL/USDT',interval:'5m',rsi:14,sma:14,emaBuyFilter:'EMA 20 > EMA 50',marginEUR:PAPER2_MARGIN,leverage:PAPER2_LEVERAGE,takerFeeRate:PAPER2_FEE,stopLossPriceMove:PAPER_STOP_LOSS,initialCapitalEUR:paper2.initial},summary:{cash:paper2.cash,realizedPnl:paper2.realized,openPosition:paper2.position},trades:paper2.trades};
 downloadPaper2File('LEO-Depot-2-Tradehistorie-'+new Date().toISOString().slice(0,10)+'.json','application/json;charset=utf-8',JSON.stringify(payload,null,2));
}
function exportPaper2CSV(){
 const fields=['side','time','price','quantity','fee','margin','notional','leverage','reason','pnl'];
 const quote=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
 const rows=[fields.join(';'),...paper2.trades.map(t=>fields.map(k=>quote(k==='time'&&t[k]?new Date(t[k]).toISOString():t[k])).join(';'))];
 downloadPaper2File('LEO-Depot-2-Tradehistorie-'+new Date().toISOString().slice(0,10)+'.csv','text/csv;charset=utf-8','\uFEFF'+rows.join('\r\n'));
}
$('paper2-export-json')?.addEventListener('click',exportPaper2JSON);
$('paper2-export-csv')?.addEventListener('click',exportPaper2CSV);


/* Depot 2 · isolated parallel risk-management comparison.
   Identical 5M SOL/USDT entries, €500 margin, 5x leverage,
   €2,500 notional and 0.045% fees per side. Does not touch live Depot 2 state. */
const PAPER2_RISK_MARGIN=500,PAPER2_RISK_LEVERAGE=5,PAPER2_RISK_NOTIONAL=PAPER2_RISK_MARGIN*PAPER2_RISK_LEVERAGE;
function paper2RiskIndicators(cs){
 const r=calculateCustomRsiSma(cs,14,14),n=cs.length,emaSeries=(period)=>{
  const out=Array(n).fill(null);if(n<period)return out;
  let v=cs.slice(0,period).reduce((a,c)=>a+c.c,0)/period;out[period-1]=v;const k=2/(period+1);
  for(let i=period;i<n;i++){v=cs[i].c*k+v*(1-k);out[i]=v;}return out;
 };
 const tr=Array(n).fill(null),atrSeries=Array(n).fill(null);let sum=0;
 for(let i=1;i<n;i++){const c=cs[i],p=cs[i-1],v=Math.max(c.h-c.l,Math.abs(c.h-p.c),Math.abs(c.l-p.c));tr[i]=v;sum+=v;if(i>14)sum-=tr[i-14]||0;if(i>=14)atrSeries[i]=sum/14;}
 return {rsi:r?.values||[],sma:r?.smoothed||[],ema20:emaSeries(20),ema50:emaSeries(50),ema200:emaSeries(200),atr:atrSeries};
}

/* Capital-aware risk model shared by 5M and 1M execution.
   Risk budget: 0.5% of current equity per trade, including estimated fees/slippage.
   Max leverage 5x. Emergency stop capped at 5% adverse move, before estimated
   5x liquidation zone. Liquidation estimate uses 0.5% maintenance margin and is indicative only. */
function paper2RiskBacktestCore(cs,config,ind,minuteMap){
 const feeRate=.00045,slippageRate=.0005,maxLeverage=5,riskFraction=.005,maintenanceMargin=.005;
 let position=null,equity=500,peak=500,maxDd=0,trades=0,wins=0,losses=0,grossWins=0,grossLosses=0,fees=0,liquidations=0,stopped=0;
 const closePosition=(rawFill,forced=false)=>{
  const fill=rawFill*(1-slippageRate),exitFee=position.qty*fill*feeRate;
  let pnl=position.qty*(fill-position.entry)-position.entryFee-exitFee;
  if(forced){liquidations++;pnl-=position.notional*.005;}
  equity+=pnl;fees+=position.entryFee+exitFee;trades++;
  if(pnl>0){wins++;grossWins+=pnl}else{losses++;grossLosses+=-pnl;}
  position=null;
 };
 const mark=(price)=>{
  const unreal=position?position.qty*(price-position.entry)-position.entryFee-position.qty*price*feeRate:0;
  const value=equity+unreal;peak=Math.max(peak,value);if(peak>0)maxDd=Math.max(maxDd,(peak-value)/peak*100);
 };
 const stopDistance=(cfg,i,entry)=>{
  let d=cfg.kind==="atr"&&ind.atr[i]!=null?ind.atr[i]*cfg.mult/entry:
    (cfg.kind==="fixed"||cfg.kind==="trend")?cfg.stop:
    cfg.kind==="trailing"?.02:.02;
  if(!Number.isFinite(d)||d<=0)d=.02;
  return Math.min(.05,Math.max(.001,d));
 };
 const enter=(c,i)=>{
  const entry=c.c*(1+slippageRate),distance=stopDistance(config,i,entry);
  const costFraction=distance+2*feeRate+2*slippageRate;
  const riskBudget=equity*riskFraction;
  const riskNotional=riskBudget/costFraction;
  const notional=Math.min(equity*maxLeverage,riskNotional);
  if(!Number.isFinite(notional)||notional<=0||equity<=0)return;
  const qty=notional/entry,entryFee=notional*feeRate,stop=entry*(1-distance);
  const liquidationPrice=entry*(1-(1/maxLeverage)+maintenanceMargin);
  position={entry,qty,notional,entryFee,stop,initialStop:stop,liquidationPrice,highWater:entry,activated:false,
    kind:config.kind,activation:config.activation||0,distance:config.distance||.015};
  fees+=entryFee;
 };
 const processCandle=(c)=>{
  if(!position)return;
  let stop=position.stop;
  if(position.kind==="trailing"&&position.activated)stop=Math.max(position.initialStop,position.highWater*(1-position.distance));
  if(c.l<=stop){
   const gapFill=c.o<stop?c.o:stop;
   const liqHit=c.l<=position.liquidationPrice;
   closePosition(liqHit&&c.o<position.liquidationPrice?c.o:gapFill,liqHit);
   if(!position)stopped++;
   return;
  }
  if(position.kind==="trailing"){
   position.highWater=Math.max(position.highWater,c.h);
   if(!position.activated&&position.highWater>=position.entry*(1+position.activation))position.activated=true;
  }
 };
 for(let i=201;i<cs.length;i++){
  const c=cs[i],prevR=ind.rsi[i-1],prevS=ind.sma[i-1],r=ind.rsi[i],s=ind.sma[i];
  const crossUp=prevR!=null&&prevS!=null&&r!=null&&s!=null&&prevR<=prevS&&r>s;
  const crossDown=prevR!=null&&prevS!=null&&r!=null&&s!=null&&prevR>=prevS&&r<s;
  if(position){
   if(minuteMap){
    for(let k=0;k<5&&position;k++){
     const m=minuteMap.get(c.t+k*60000);
     if(!m)throw Error('Fehlende 1M-Kerze bei '+new Date(c.t+k*60000).toISOString());
     processCandle(m);if(position)mark(m.c);
    }
   }else{processCandle(c);if(position)mark(c.c);}
   if(position&&crossDown)closePosition(c.c,false);
  }
  if(!position&&equity>0&&crossUp&&ind.ema20[i]!=null&&ind.ema50[i]!=null&&ind.ema20[i]>ind.ema50[i]){
   const trendOk=config.kind!=="trend"||(ind.ema50[i]!=null&&ind.ema200[i]!=null&&ind.ema50[i]>ind.ema200[i]);
   if(trendOk)enter(c,i);
  }
  mark(c.c);
  if(equity<=0)break;
 }
 if(position){closePosition(cs[cs.length-1].c,false);position=null;}
 const grossLossesSafe=grossLosses,profitFactor=grossLossesSafe?grossWins/grossLossesSafe:(grossWins?Infinity:0);
 return {name:config.name,category:config.category,net:equity-500,returnPct:(equity-500)/500*100,trades,wins,losses,
  winRate:trades?wins/trades*100:0,maxDd,fees,profitFactor,liquidations,stopped,endingEquity:equity};
}
function paper2RiskBacktest5m(cs,config,ind){return paper2RiskBacktestCore(cs,config,ind,null);}
function paper2RiskBacktest1m(cs,minuteMap,config,ind){return paper2RiskBacktestCore(cs,config,ind,minuteMap);}

function buildPaper2RiskResults(cs){
 const ind=paper2RiskIndicators(cs),configs=[
  {kind:"fixed",category:"Referenz",name:"Aktuell · RSI + Notfall-Stop 2 %",stop:.02},
  ...[.005,.01,.015,.025].map(v=>({kind:"fixed",category:"A · Fester Stop",name:"Stop "+(v*100).toLocaleString("de-DE")+" %",stop:v})),
  ...[1,1.5,2,2.5].map(v=>({kind:"atr",category:"B · ATR-Stop",name:v.toLocaleString("de-DE")+" × ATR(14)",mult:v})),
  ...[.01,.02,.03].map(v=>({kind:"trailing",category:"C · Trailing Stop",name:"Aktivierung +"+(v*100).toLocaleString("de-DE")+" % · Abstand 1,5 %",activation:v,distance:.015})),
  {kind:"trend",category:"D · Trendfilter",name:"Zusatzfilter EMA 50 > EMA 200 · Notfall-Stop 2 %",stop:.02}
 ];
 return configs.map(c=>paper2RiskBacktest5m(cs,c,ind));
}

/* 1M execution replay: 5M bars still determine signals; 1M OHLC only refines stop fills. */
function paper2RiskBacktest1m(cs,minuteMap,config,ind){
 const feeRate=.00045,notional=PAPER2_RISK_NOTIONAL;
 let position=null,realized=0,peak=PAPER2_RISK_MARGIN,maxDd=0,trades=0,wins=0,losses=0,grossWins=0,grossLosses=0,fees=0;
 const record=(fill)=>{const exitFee=position.qty*fill*feeRate,pnl=position.qty*(fill-position.entry)-position.entryFee-exitFee;realized+=pnl;fees+=position.entryFee+exitFee;trades++;if(pnl>0){wins++;grossWins+=pnl}else{losses++;grossLosses+=-pnl;}position=null;};
 const equityAt=(price)=>PAPER2_RISK_MARGIN+realized+(position?position.qty*(price-position.entry)-position.entryFee-position.qty*price*feeRate:0);
 for(let i=201;i<cs.length;i++){
  const c=cs[i],prevR=ind.rsi[i-1],prevS=ind.sma[i-1],r=ind.rsi[i],s=ind.sma[i];
  const crossUp=prevR!=null&&prevS!=null&&r!=null&&s!=null&&prevR<=prevS&&r>s;
  const crossDown=prevR!=null&&prevS!=null&&r!=null&&s!=null&&prevR>=prevS&&r<s;
  if(position){
   for(let k=0;k<5&&position;k++){
    const m=minuteMap.get(c.t+k*60000);
    if(!m)throw Error('Fehlende 1M-Kerze bei '+new Date(c.t+k*60000).toISOString());
    const stop=position.kind==="trailing"&&position.activated?Math.max(position.entry,position.highWater*(1-position.distance)):position.stop;
    if(stop!=null&&m.l<=stop){record(m.o<stop?m.o:stop);break;}
    if(position.kind==="trailing"){
     position.highWater=Math.max(position.highWater,m.h);
     if(!position.activated&&position.highWater>=position.entry*(1+position.activation))position.activated=true;
    }
   }
   if(position&&crossDown)record(c.c);
  }
  if(!position&&crossUp&&ind.ema20[i]!=null&&ind.ema50[i]!=null&&ind.ema20[i]>ind.ema50[i]){
   const trendOk=config.kind!=="trend"||(ind.ema50[i]!=null&&ind.ema200[i]!=null&&ind.ema50[i]>ind.ema200[i]);
   if(trendOk){
    const entry=c.c,entryFee=notional*feeRate,stop=(config.kind==="fixed"||config.kind==="trend")?entry*(1-config.stop):config.kind==="atr"&&ind.atr[i]!=null?entry-ind.atr[i]*config.mult:null;
    position={entry,qty:notional/entry,entryFee,stop,highWater:entry,kind:config.kind,activation:config.activation||0,distance:config.distance||0,activated:false};fees+=entryFee;
   }
  }
  const eq=equityAt(c.c);peak=Math.max(peak,eq);if(peak>0)maxDd=Math.max(maxDd,(peak-eq)/peak*100);
 }
 if(position){const last=cs[cs.length-1];record(last.c);}
 const profitFactor=grossLosses?grossWins/grossLosses:(grossWins?Infinity:0);
 return {name:config.name,category:config.category,net:realized,returnPct:realized/PAPER2_RISK_MARGIN*100,trades,wins,losses,winRate:trades?wins/trades*100:0,maxDd,fees,profitFactor};
}
function buildPaper2RiskResults1m(cs,minuteRaw){
 const ind=paper2RiskIndicators(cs),minuteCandles=candles(minuteRaw),minuteMap=new Map(minuteCandles.map(c=>[c.t,c]));
 for(let i=201;i<cs.length;i++)for(let k=0;k<5;k++)if(!minuteMap.has(cs[i].t+k*60000))throw Error('1M-Datenlücke: '+new Date(cs[i].t+k*60000).toLocaleString('de-DE')+'. Bitte Zeitraum erneut laden.');
 const configs=[
  {kind:"fixed",category:"Referenz",name:"Aktuell · RSI + Notfall-Stop 2 %",stop:.02},
  ...[.005,.01,.015,.025].map(v=>({kind:"fixed",category:"A · Fester Stop",name:"Stop "+(v*100).toLocaleString("de-DE")+" %",stop:v})),
  ...[1,1.5,2,2.5].map(v=>({kind:"atr",category:"B · ATR-Stop",name:v.toLocaleString("de-DE")+" × ATR(14)",mult:v})),
  ...[.01,.02,.03].map(v=>({kind:"trailing",category:"C · Trailing Stop",name:"Aktivierung +"+(v*100).toLocaleString("de-DE")+" % · Abstand 1,5 %",activation:v,distance:.015})),
  {kind:"trend",category:"D · Trendfilter",name:"Zusatzfilter EMA 50 > EMA 200 · Notfall-Stop 2 %",stop:.02}
 ];
 return configs.map(c=>paper2RiskBacktest1m(cs,minuteMap,c,ind));
}


function renderPaper2RiskResults(results5m,results1m,days,barCount,minuteCount){
 const host=$('paper2-risk-results');if(!host)return;
 const money=v=>(v<0?"−":"+")+euro(Math.abs(v));
 const table=(results,label)=>{const sorted=[...results].sort((a,b)=>b.net-a.net),best=sorted[0];return '<div class="risk-result-summary"><b>'+label+' · Beste: '+best.category+' · '+best.name+'</b><strong class="'+(best.net>=0?'positive':'negative')+'">'+money(best.net)+'</strong><small>Netto nach Gebühren · '+best.returnPct.toFixed(2).replace('.',',')+' % auf 500 € Margin</small></div><div class="risk-table-wrap"><table class="risk-table"><thead><tr><th>Variante</th><th>Netto</th><th>Trades</th><th>Treffer</th><th>Max. DD</th><th>Gebühren</th><th>Liquid.</th><th>PF</th></tr></thead><tbody>'+sorted.map(x=>'<tr><td><b>'+x.category+'</b><small>'+x.name+'</small></td><td class="'+(x.net>=0?'positive':'negative')+'">'+money(x.net)+'</td><td>'+x.trades+'</td><td>'+x.winRate.toFixed(1).replace('.',',')+' %</td><td>'+x.maxDd.toFixed(2).replace('.',',')+' %</td><td>'+euro(x.fees)+'</td><td>'+x.liquidations+'</td><td>'+(Number.isFinite(x.profitFactor)?x.profitFactor.toFixed(2).replace('.',','):'∞')+'</td></tr>').join('')+'</tbody></table></div>';};
 host.innerHTML='<div class="risk-result-meta">'+days+' Tage · '+barCount.toLocaleString('de-DE')+' abgeschlossene 5M-Kerzen · '+minuteCount.toLocaleString('de-DE')+' abgeschlossene 1M-Kerzen · Dynamische Positionsgröße · max. 5× Hebel · max. 0,5 % Risikobudget je Trade · 0,045 % Gebühr je Order</div>'+table(results5m,'Bisherige Simulation · 5M-Ausführung')+table(results1m,'Neue Simulation · 1M-Ausführung')+'<p class="risk-result-note">Beide Tabellen verwenden identische 5M-Einstiegssignale. Die Positionsgröße wird dynamisch so begrenzt, dass Stop-Risiko inklusive geschätzter Gebühren und Slippage höchstens 0,5 % des aktuellen Eigenkapitals beträgt (maximal 5× Hebel). Jeder Trade erhält einen initialen Schutzstop; ATR- und Trailing-Varianten dürfen ihn nur enger nachziehen. Ein zusätzlicher 5-%-Notstopp liegt vor der modellierten 5×-Liquidationszone. Liquidationen werden separat gezählt. Bei Kurslücken kann auch ein Stop übersprungen werden. Die angenommene Maintenance Margin von 0,5 % ist eine Modellannahme und muss vor Live-Nutzung mit den tatsächlichen Börsenregeln abgeglichen werden.</p>';
}

async function runPaper2RiskComparison(){
 const btn=$('paper2-risk-run'),status=$('paper2-risk-status');if(btn.disabled)return;
 btn.disabled=true;btn.textContent='VERGLEICH LÄUFT …';
 try{
  const days=Number($('paper2-risk-days').value||7);status.textContent='Lade historische SOL/USDT-5M-Kerzen …';
  const raw5=await fetchKlinesRange('SOLUSDT','5m',days),cs=candles(raw5).filter(c=>c.t+300000<=Date.now());
  if(cs.length<250)throw Error('Zu wenige abgeschlossene 5M-Kerzen für einen aussagekräftigen Vergleich.');
  status.textContent='Lade zugehörige SOL/USDT-1M-Kerzen …';
  const raw1=await fetchKlinesRange('SOLUSDT','1m',days),minutes=raw1.filter(x=>Number(x[0])+60000<=Date.now());
  if(minutes.length<cs.length*4)throw Error('Zu wenige 1M-Kerzen erhalten. Bitte Zeitraum verkürzen oder erneut versuchen.');
  status.textContent='Berechne alte 5M- und neue 1M-Ausführung …';
  const results5=buildPaper2RiskResults(cs),results1=buildPaper2RiskResults1m(cs,minutes);
  renderPaper2RiskResults(results5,results1,days,cs.length,minutes.length);
  status.textContent='Vergleich abgeschlossen · 5M gegen 1M · '+results1.length+' Varianten je Ausführung · Depot 2 und Trade-Historie unverändert.';
 }catch(error){status.textContent='Vergleich fehlgeschlagen: '+error.message;console.error('Depot 2 risk comparison',error);}
 finally{btn.disabled=false;btn.textContent='5M- UND 1M-AUSFÜHRUNG VERGLEICHEN';}
}
$('paper2-risk-run').addEventListener('click',runPaper2RiskComparison);

async function reconcilePaper2History(){
 const btn=$('paper2-reconcile'),status=$('paper2-reconcile-status');if(btn.disabled)return;
 btn.disabled=true;btn.textContent='DATEN WERDEN GELADEN …';
 try{
  const days=Number($('paper2-reconcile-days').value||7);
  const source=depotSources.depot2;status.textContent='Lade '+days+' Tage '+sourceName(source)+'-5M-Kerzen für SOL/USDT …';
  const raw=source==='gate'?await fetchGateKlinesRange('SOL_USDT','5m',days):await fetchKlinesRange('SOLUSDT','5m',days),all=candles(raw);
  if(!Array.isArray(paper2.reconciledSignalKeys))paper2.reconciledSignalKeys=[];
  // Vorhandener Depotzustand bleibt erhalten; nur Zeit nach dem letzten vorhandenen Trade wird rekonstruiert.
  const lastTradeTime=paper2.trades.reduce((v,t)=>Math.max(v,Number(t.time)||0),0);
  const fromTime=lastTradeTime||0;
  const before=paper2.trades.length;
  const processed=processPaper2Candles(all,paper2LastPrice,fromTime);
  const added=paper2.trades.length-before;
  paper2.lastProcessedTime=Math.max(Number(paper2.lastProcessedTime)||0,all.filter(c=>c.t+300000<=Date.now()).at(-1)?.t||0);
  paper2.lastReconciledAt=Date.now();savePaper2();renderPaper2(paper2LastPrice);
  status.textContent='Abgleich abgeschlossen: '+added+' Trades nachgetragen · '+processed+' abgeschlossene 5M-Kerzen geprüft · '+days+' Tage.';
  const el=$('paper2-status');if(el)el.textContent='Historischer Abgleich abgeschlossen · '+added+' Trades nachgetragen';
 }catch(error){status.textContent='Abgleich fehlgeschlagen: '+error.message;console.error('Depot 2 history reconciliation',error);}
 finally{btn.disabled=false;btn.textContent='FEHLENDE TRADES NACHHOLEN';}
}
$('paper2-reconcile').addEventListener('click',reconcilePaper2History);
$('paper2-reset').addEventListener('click',()=>{if(!confirm('Depot 2 wirklich auf 2.000 € zurücksetzen und die Trade-Historie löschen?'))return;paper2={version:2,initial:PAPER2_START,cash:PAPER2_START,position:null,trades:[],realized:0,lastProcessedTime:null,reconciledSignalKeys:[],startedAt:Date.now()};savePaper2();$('paper2-status').textContent='Depot 2 zurückgesetzt · wartet auf neues Signal';renderPaper2(paper2LastPrice)});
renderPaper2();

// Einmaliger Nachtrag und Preisabgleich des historischen Kaufs vom 29.12.2026.
// Vereinbarter Kaufkurs: 59,16 USDT. Der vorhandene Depotbestand bleibt erhalten.
(function restoreHistoricalBuy(){
 const signalId='manual-buy-sol-2026-12-29-2200';
 const signalTime=new Date('2026-12-29T22:00:00+01:00').getTime();
 let trade=paper.trades.find(t=>t.signalId===signalId);
 if(!trade)trade=paper.trades.find(t=>t.side==='BUY'&&Math.abs(t.time-signalTime)<3*60*60*1000);
 if(!trade)trade=paper.trades.find(t=>t.side==='BUY'&&new Date(t.time).toDateString()===new Date(signalTime).toDateString());
 if(trade){
  // Korrigierter historischer Kauf: 59,16 USDT ist der vereinbarte Ausführungskurs.
  // Menge wird aus dem ursprünglichen Einsatz abzüglich der 0,10-%-Kaufgebühr neu berechnet.
  const correctedPrice=59.16;
  const originalCost=Number(paper.position?.costBasis||trade.quantity*trade.price+trade.fee||PAPER_START);
  const correctedFee=originalCost*PAPER_FEE;
  const correctedQuantity=(originalCost-correctedFee)/correctedPrice;
  trade.signalId=signalId;trade.price=correctedPrice;trade.marketPrice=correctedPrice;
  trade.quantity=correctedQuantity;trade.fee=correctedFee;
  trade.reason='Manueller Kauf · 1H-RSI kreuzt SMA 14 aufwärts · vereinbarter Ausführungskurs 59,16 USDT';
  if(paper.position&&Math.abs((paper.position.entryTime||trade.time)-trade.time)<60*60*1000){
   paper.position.entryPrice=correctedPrice;
   paper.position.quantity=correctedQuantity;
   paper.position.costBasis=originalCost;
  }
  savePaper();renderPaper(paperLastPrice);
  $('paper-status').textContent='Historischer Kaufkurs und SOL-Menge auf 59,16 USDT korrigiert';
  return;
 }
 if(paper.position||paper.trades.length||Math.abs(paper.cash-paper.initial)>0.000001)return;
 const cashSpent=paper.cash,fee=cashSpent*PAPER_FEE,marketPrice=59.16;
 const executionPrice=marketPrice,quantity=(cashSpent-fee)/executionPrice;
 paper.position={quantity,entryPrice:executionPrice,costBasis:cashSpent,entryTime:signalTime};
 paper.cash=0;
 paper.trades.unshift({side:'BUY',time:signalTime,price:executionPrice,marketPrice,quantity,fee,reason:'Manueller Kauf · 1H-RSI kreuzt SMA 14 aufwärts · vereinbarter Kurs 59,16 USDT',pnl:null,signalId});
 paper.lastSignalKey='historical-buy-2026-12-29-2200';
 savePaper();renderPaper(paperLastPrice);
 $('paper-status').textContent='Historischer Kauf nachgetragen · 29.12.2026 · 59,16 USDT';
})();
 
async function ensureChartLibrary(){
 if(window.LightweightCharts)return true;
 if(window._leoChartLibraryPromise)return window._leoChartLibraryPromise;
 window._leoChartLibraryPromise=new Promise(resolve=>{
  const script=document.createElement('script');
  script.src='https://cdn.jsdelivr.net/npm/lightweight-charts@5.0.8/dist/lightweight-charts.standalone.production.js';
  script.onload=()=>resolve(!!window.LightweightCharts);
  script.onerror=()=>resolve(false);
  document.head.appendChild(script);
 });
 return window._leoChartLibraryPromise;
}
let refreshInFlight=false;
async function refresh(){
 if(refreshInFlight)return;
 refreshInFlight=true;
 const meta=coins[activeCoin];
 try{
  if(!await ensureChartLibrary())throw Error('TradingView Chartbibliothek konnte über beide CDNs nicht geladen werden');
  let ticker,raw;
  if(activeCoin==='SOL'&&depotSources.depot1==='gate'){
   const [gateTicker,gateChartRaw]=await Promise.all([gateApi('/spot/tickers?currency_pair=SOL_USDT'),sourceCandles('gate',interval,300)]);
   ticker={lastPrice:gateTicker[0].last,priceChangePercent:gateTicker[0].change_percentage};raw=gateChartRaw;
  }else{
   [ticker,raw]=await Promise.all([api('/ticker/24hr?symbol='+meta.symbol),api('/klines?symbol='+meta.symbol+'&interval='+interval+'&limit=300')]);
  }
  const [depot1Price,hourRaw,quarterRaw,fiveRaw]=await Promise.all([sourceTicker(depotSources.depot1),sourceCandles(depotSources.depot1,'1h'),sourceCandles(depotSources.depot1,'15m'),sourceCandles(depotSources.depot1,'5m',1000)]);
  $('sol-price').textContent=fmt(+ticker.lastPrice);
  const dailyChange=Number(ticker.priceChangePercent);
  $('sol-change').textContent=pct(dailyChange);
  $('sol-change').className='change chart-change '+(dailyChange>=0?'positive':'negative');
  $('coin-name').textContent=meta.name.toUpperCase();$('coin-pair').textContent=activeCoin+'-USDT';$('coin-logo').src=meta.logo;$('coin-logo').alt=meta.name;
  if($('connection-status'))$('connection-status').textContent='LIVE';
  $('market-status').textContent='LIVE-DATEN';
  draw(raw);
  if($('rsi-stage'))drawRsi(candles(raw));
  renderBuyGauge(candles(hourRaw),candles(quarterRaw));
  if(activeCoin==='SOL')renderAnalysis(candles(hourRaw),candles(quarterRaw));
  paperLastPrice=depot1Price;processPaperSignal(candles(hourRaw),candles(quarterRaw),paperLastPrice,candles(fiveRaw));renderPaper(paperLastPrice);
  if(activeCoin==='SOL'){try{const [price,fiveMinRaw]=await Promise.all([sourceTicker(depotSources.depot2),sourceCandles(depotSources.depot2,'5m',1000)]);paper2LastPrice=price;processPaper2Signal(candles(fiveMinRaw),paper2LastPrice);renderPaper2(paper2LastPrice);}catch(paper2Error){const el=$('paper2-status');if(el)el.textContent='Depot 2: '+sourceName(depotSources.depot2)+'-5M-Daten derzeit nicht erreichbar';console.error('Depot 2 5M data',paper2Error);}}
 }catch(e){if($('connection-status'))$('connection-status').textContent='OFFLINE';$('market-status').textContent='DATEN NICHT VERFÜGBAR';console.error(e)}
 finally{refreshInFlight=false;}
}
document.querySelectorAll('[data-rsi-interval]').forEach(b=>b.addEventListener('click',()=>{
 analysisRsiInterval=b.dataset.rsiInterval;
 document.querySelectorAll('[data-rsi-interval]').forEach(x=>{const active=x===b;x.classList.toggle('active',active);x.setAttribute('aria-pressed',String(active))});
 refresh();
}));
document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>{activateTab(b.dataset.tab);window.scrollTo({top:0,behavior:'instant'});if(b.dataset.tab==='Backtest'&&!window.btRun)$('bt-status').textContent='Bereit. Starte den historischen SOL-Test.'}));

function closeCoinMenu(){const m=$('coin-menu'),b=$('coin-select');m.hidden=true;b.setAttribute('aria-expanded','false')}
$('coin-select').addEventListener('click',()=>{const m=$('coin-menu'),open=m.hidden;m.hidden=!open;$('coin-select').setAttribute('aria-expanded',String(open))});
document.querySelectorAll('[data-coin]').forEach(b=>b.addEventListener('click',()=>{activeCoin=b.dataset.coin;chartNeedsFit=true;document.querySelectorAll('[data-coin]').forEach(x=>x.classList.toggle('active',x===b));closeCoinMenu();refresh()}));
document.addEventListener('click',e=>{if(!e.target.closest('.coin-select-wrap'))closeCoinMenu()});
document.querySelectorAll('[data-indicator]').forEach(b=>b.addEventListener('click',()=>{
 const key=b.dataset.indicator;indicatorState[key]=!indicatorState[key];
 b.classList.toggle('selected',indicatorState[key]);b.setAttribute('aria-pressed',String(indicatorState[key]));
 if(key==='volume'){
  if(volumeSeries){try{tvChart.removeSeries(volumeSeries)}catch(e){}volumeSeries=null;}
  else if(chartData.length){
   try{
    volumeSeries=tvChart.addSeries(window.LightweightCharts.HistogramSeries,{priceScaleId:'leo-volume',priceFormat:{type:'volume'},base:0,lastValueVisible:false,priceLineVisible:false});
    tvChart.priceScale('leo-volume').applyOptions({scaleMargins:{top:.82,bottom:0},visible:false});
    volumeSeries.setData(chartData.map(c=>({time:Math.floor(c.t/1000),value:c.v,color:c.c>=c.o?'rgba(40,224,176,.68)':'rgba(255,113,133,.68)'})));
   }catch(error){console.warn('Volume konnte nicht aktiviert werden',error);volumeSeries=null;}
  }
 }else if(emaSeries[key])emaSeries[key].applyOptions({visible:indicatorState[key]});
}));
document.querySelectorAll('[data-chart-type]').forEach(b=>b.addEventListener('click',()=>{chartType=b.dataset.chartType;document.querySelectorAll('[data-chart-type]').forEach(x=>{let on=x===b;x.classList.toggle('selected',on);x.setAttribute('aria-pressed',String(on))});if(chartData.length)draw(chartData.map(c=>[c.t,c.o,c.h,c.l,c.c,c.v]))}));
document.querySelectorAll('[data-interval]').forEach(b=>b.addEventListener('click',()=>{
 interval=b.dataset.interval;chartNeedsFit=true;
 document.querySelectorAll('[data-interval]').forEach(x=>x.classList.toggle('selected',x===b));
 refresh();
}));
// LEO Strategy Builder draft
const btIndicators={RSI:{label:'RSI',defaults:{length:10},fields:[['length','RSI-Länge',2,100]],ops:['größer als','kleiner als','kreuzt SMA aufwärts','kreuzt SMA abwärts','liegt nahe SMA']},EMA:{label:'EMA',defaults:{length:200},fields:[['length','EMA-Länge',2,500]],ops:['Kurs über EMA','Kurs unter EMA','EMA steigt','EMA fällt']},SMA:{label:'SMA',defaults:{length:50},fields:[['length','SMA-Länge',2,500]],ops:['Kurs über SMA','Kurs unter SMA','SMA steigt','SMA fällt']},MACD:{label:'MACD',defaults:{fast:12,slow:26,signal:9},fields:[['fast','Schnell',2,100],['slow','Langsam',2,200],['signal','Signal',2,100]],ops:['kreuzt aufwärts','kreuzt abwärts','Histogramm größer 0','Histogramm kleiner 0']},ATR:{label:'ATR',defaults:{length:14},fields:[['length','ATR-Länge',2,100]],ops:['größer als','kleiner als','steigt','fällt']},BB:{label:'Bollinger Bands',defaults:{length:20,mult:2},fields:[['length','Länge',2,200],['mult','Abweichung',0.5,5]],ops:['Kurs über oberem Band','Kurs unter unterem Band','Kurs kreuzt mittleres Band aufwärts','Kurs kreuzt mittleres Band abwärts']},Volume:{label:'Volumen',defaults:{length:20},fields:[['length','Durchschnittslänge',2,200]],ops:['Volumen über Durchschnitt','Volumen unter Durchschnitt','Volumen steigt']}};
let btNodeId=0;const makeCondition=()=>({id:++btNodeId,type:'condition',indicator:'RSI',timeframe:'same',settings:{length:10},op:'größer als',value:'50'});const makeGroup=()=>({id:++btNodeId,type:'group',logic:'AND',children:[makeCondition()]});const btTrees={entry:makeGroup(),exit:makeGroup()};
function btFind(nodes,id){for(const n of nodes){if(n.id===id)return n;if(n.type==='group'){const f=btFind(n.children,id);if(f)return f;}}return null;}
function btRemove(nodes,id){const i=nodes.findIndex(n=>n.id===id);if(i>=0){nodes.splice(i,1);return true;}for(const n of nodes)if(n.type==='group'&&btRemove(n.children,id))return true;return false;}
function btRenderNode(n,side,depth=0){if(n.type==='group')return '<div class="bt-group"><div class="bt-group-head"><b>GRUPPE</b><select data-node="'+n.id+'" data-field="logic"><option value="AND" '+(n.logic==='AND'?'selected':'')+'>UND · alle</option><option value="OR" '+(n.logic==='OR'?'selected':'')+'>ODER · eine reicht</option></select><button class="bt-remove" data-remove="'+n.id+'" data-side="'+side+'">×</button></div><div class="bt-group-children">'+n.children.map(x=>btRenderNode(x,side,depth+1)).join('<div class="bt-logic-join">'+n.logic+'</div>')+'</div><div class="bt-nested-actions"><button data-add-condition="'+side+'" data-parent="'+n.id+'">＋ Bedingung</button><button data-add-group="'+side+'" data-parent="'+n.id+'">＋ Untergruppe</button></div></div>';const m=btIndicators[n.indicator];return '<div class="bt-condition"><div class="bt-condition-top"><b>INDIKATOR-BEDINGUNG</b><button class="bt-remove" data-remove="'+n.id+'" data-side="'+side+'">×</button></div><div class="bt-condition-grid"><label>Indikator<select data-node="'+n.id+'" data-field="indicator">'+Object.keys(btIndicators).map(k=>'<option value="'+k+'" '+(n.indicator===k?'selected':'')+'>'+btIndicators[k].label+'</option>').join('')+'</select></label><label>Zeitfenster<select data-node="'+n.id+'" data-field="timeframe"><option value="same">Backtest-Zeitrahmen</option><option value="15m">15 Minuten</option><option value="1h">1 Stunde</option><option value="4h">4 Stunden</option><option value="1d">1 Tag</option></select></label></div><div class="bt-condition-grid">'+m.fields.map(f=>'<label>'+f[1]+'<input type="number" min="'+f[2]+'" max="'+f[3]+'" value="'+(n.settings[f[0]]??m.defaults[f[0]])+'" data-node="'+n.id+'" data-setting="'+f[0]+'"></label>').join('')+'</div><div class="bt-condition-grid"><label>Trigger<select data-node="'+n.id+'" data-field="op">'+m.ops.map(o=>'<option '+(n.op===o?'selected':'')+'>'+o+'</option>').join('')+'</select></label><label>Vergleichswert<input type="number" step="any" value="'+n.value+'" data-node="'+n.id+'" data-field="value"></label></div></div>';}
function btRender(){for(const side of ['entry','exit'])$('bt-'+side+'-tree').innerHTML=btRenderNode(btTrees[side],side);let c=0,g=0;const walk=ns=>ns.forEach(n=>{if(n.type==='condition')c++;else{g++;walk(n.children);}});walk([btTrees.entry,btTrees.exit]);$('bt-builder-summary').textContent=c+' Bedingungen · '+g+' Gruppen · UND/ODER frei kombinierbar';}
function btAdd(side,parent,type){const target=parent?btFind([btTrees[side]],Number(parent)):btTrees[side];if(target&&target.type==='group')target.children.push(type==='group'?makeGroup():makeCondition());btRender();}
document.addEventListener('click',e=>{const add=e.target.closest('[data-add-condition],[data-add-group]');if(add){btAdd(add.dataset.addCondition||add.dataset.addGroup,add.dataset.parent,add.hasAttribute('data-add-group')?'group':'condition');return;}const rem=e.target.closest('[data-remove]');if(rem){const side=rem.dataset.side,id=Number(rem.dataset.remove);if(id!==btTrees[side].id)btRemove([btTrees[side]],id);btRender();}});
document.addEventListener('change',e=>{const el=e.target,id=Number(el.dataset.node);if(!id)return;for(const side of ['entry','exit']){const n=btFind([btTrees[side]],id);if(!n)continue;if(el.dataset.field==='logic'&&n.type==='group')n.logic=el.value;else if(el.dataset.field==='indicator'&&n.type==='condition'){n.indicator=el.value;n.settings={...btIndicators[el.value].defaults};n.op=btIndicators[el.value].ops[0];}else if(el.dataset.field&&n.type==='condition')n[el.dataset.field]=el.value;else if(el.dataset.setting&&n.type==='condition')n.settings[el.dataset.setting]=Number(el.value);btRender();return;}});
$('run-backtest').addEventListener('click',()=>{$('bt-status').textContent='Der Strategie-Builder ist konfigurierbar. Die Backtest-Engine wird im nächsten Schritt mit den hier definierten Bedingungen verbunden.';});
btRender();
document.querySelectorAll('[data-interval]').forEach(x=>{const active=x.dataset.interval===interval;x.classList.toggle('selected',active)});
const TAB_KEY='leo-active-tab';
function activateTab(tab,remember=true){const valid=[...document.querySelectorAll('[data-view]')].some(v=>v.dataset.view===tab);if(!valid)tab='Übersicht';document.querySelector('.v50').classList.toggle('overview-active',tab==='Übersicht');document.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('active',x.dataset.tab===tab));document.querySelectorAll('[data-view]').forEach(v=>{const show=v.dataset.view===tab;v.hidden=!show;v.classList.toggle('active',show)});if(remember)try{localStorage.setItem(TAB_KEY,tab)}catch(e){} }
try{activateTab(localStorage.getItem(TAB_KEY)||'Übersicht',false)}catch(e){activateTab('Übersicht',false)}
bindDepotSource('paper-source-select','depot1');bindDepotSource('paper2-source-select','depot2');updateSourceLabels();refresh();setInterval(refresh,60000);