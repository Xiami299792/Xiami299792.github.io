import * as T from './three.js'
const $=s=>document.querySelector(s),pi=Math.PI,{cos,sin,abs,min,max,hypot}=Math,clamp=(x,a,b)=>max(a,min(x,b))
const embeddedAssets=globalThis.__FUXING_ASSETS__||{},asset=url=>embeddedAssets[url]||url
const progressEl=$('#progress'),progressBar=$('#bar')
let loadFailed=false
function setLoad(fraction,label){
 if(loadFailed)return
 progressBar.style.width=(max(0,min(1,fraction))*100).toFixed(1)+'%'
 if(label)progressEl.textContent=label
}
function failLoad(err){
 console.error(err);loadFailed=true
 progressEl.textContent='校园资源加载失败，请检查网络后重试'
 $('#retry').hidden=false
}
$('#retry').onclick=()=>location.reload()
addEventListener('error',e=>{if(!$('#load').hidden)failLoad(e.error||new Error(e.message))})
addEventListener('unhandledrejection',e=>{if(!$('#load').hidden)failLoad(e.reason)})
const mobile=matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints>0 && Math.min(screen.width,screen.height)<=900)
const scene=new T.Scene(),cam=new T.PerspectiveCamera(68,1,.055,540),canvas=$('#view')
let rend
try{rend=new T.WebGLRenderer({canvas,antialias:!mobile,powerPreference:'high-performance'})}catch(e){$('#progress').textContent='无法启动 WebGL，请启用浏览器硬件加速';throw e}
let turned=false
function localDelta(x,y){return turned?[y,-x]:[x,y]}
function resize(){
 const w=innerWidth,h=innerHeight
 turned=mobile && w<h
 const width=turned?h:w,height=turned?w:h
 const body=document.body
 body.style.setProperty('--wide',width+'px')
 body.style.setProperty('--short',height+'px')
 body.classList.toggle('handheld',mobile)
 body.classList.toggle('turned',turned)
 cam.aspect=width/height
 cam.updateProjectionMatrix()
 rend.setPixelRatio(min(devicePixelRatio,mobile?1.25:1.6))
 rend.setSize(width,height,false)
}
const full=$('#full')
full.hidden=!mobile||!document.fullscreenEnabled||!document.documentElement.requestFullscreen
full.onclick=async()=>{
 try{
  if(document.fullscreenElement){await document.exitFullscreen();return}
  await document.documentElement.requestFullscreen()
  await screen.orientation?.lock?.('landscape')
 }catch{ /* The rotated layout works without a native screen lock. */ }
 resize()
}
document.addEventListener('fullscreenchange',()=>{
 const active=!!document.fullscreenElement
 full.setAttribute('aria-label',active?'退出全屏':'全屏横屏')
 full.setAttribute('aria-pressed',String(active))
 full.classList.toggle('on',active)
 if(!active)try{screen.orientation?.unlock?.()}catch{}
 resize()
})
resize()
addEventListener('resize',resize)
window.visualViewport?.addEventListener('resize',resize)
screen.orientation?.addEventListener?.('change',()=>requestAnimationFrame(resize))

const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function getBuffer(url,tries=4,timeout=30000){
 let last
 for(let a=1;a<=tries;a++){
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),timeout)
  try{
   const res=await fetch(asset(url),{signal:ctl.signal})
   if(!res.ok)throw new Error('HTTP '+res.status)
   const buf=await res.arrayBuffer()
   clearTimeout(timer)
   return buf
  }catch(e){
   clearTimeout(timer);last=e
   if(a<tries)await sleep(450*a)
  }
 }
 throw new Error('无法加载 '+url+(last?`：${last.message||last}`:''))
}
async function getJSON(url){return JSON.parse(new TextDecoder().decode(await getBuffer(url)))}
async function loadTerrain(){
 const info=await getJSON('land.bin.json')
 const bytes=new Uint8Array(info.size)
 let next=0,done=0
 const worker=async()=>{
  for(;;){
   const i=next++
   if(i>=info.chunks)return
   const part=await getBuffer(info.prefix+i)
   if(i*info.chunkSize+part.byteLength>info.size)throw new Error('资源分块超出范围')
   bytes.set(new Uint8Array(part),i*info.chunkSize)
   done+=part.byteLength
   const p=min(1,done/info.size)
   setLoad(.75*p,'正在载入校园地形 '+Math.round(p*100)+'%')
  }
 }
 await Promise.all(Array.from({length:Math.min(4,info.chunks)},worker))
 if(done!==info.size)throw new Error(`资源分块不完整（${done}/${info.size}）`)
 return bytes.buffer
}

const sun=new T.DirectionalLight(),sky=new T.HemisphereLight(0xe1f1ff,0xffddbd,2),skyDome=new T.Mesh(new T.SphereGeometry(470,32,24),new T.ShaderMaterial({side:T.BackSide,uniforms:{top:{value:new T.Color()},bottom:{value:new T.Color()},light:{value:new T.Color()}},vertexShader:'varying vec3 v; void main(){ v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:`varying vec3 v;uniform vec3 top,bottom,light;void main(){
 vec3 n=normalize(v);float a=max(0.,dot(n,normalize(vec3(-.45,.68,-.5))));
 gl_FragColor=vec4(mix(bottom,top,pow(clamp(n.y*1.55,0.,1.),.65))+light*(.23*pow(a,12.)+pow(a,600.)),1.);
 #include <colorspace_fragment>
 }`}))
scene.add(sky,sun,sun.target,skyDome);scene.fog=new T.FogExp2(0xe4edf1,.0051)
rend.shadowMap.enabled=true;rend.shadowMap.type=T.PCFSoftShadowMap;rend.shadowMap.autoUpdate=false
sun.castShadow=true;sun.shadow.mapSize.setScalar(mobile?1024:2048);Object.assign(sun.shadow.camera,{left:-44,right:44,top:44,bottom:-44,near:.1,far:230});sun.shadow.camera.updateProjectionMatrix();sun.shadow.bias=-.0002;sun.shadow.normalBias=.037
const tex={},mats={},fails=[]
function texture(n){return tex[n]}
function decodeImage(blob){
 return new Promise((resolve,reject)=>{
  const url=URL.createObjectURL(blob),img=new Image()
  img.onload=()=>{URL.revokeObjectURL(url);resolve(img)}
  img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('贴图解码失败'))}
  img.src=url
 })
}
async function loadTextures(names){
 let next=0,done=0
 const worker=async()=>{
  for(;;){
   const i=next++
   if(i>=names.length)return
   const n=names[i]
   try{
    const buf=await getBuffer(n+'.webp')
    const img=await decodeImage(new Blob([buf],{type:'image/webp'}))
    const t=new T.Texture(img)
    t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=4;t.colorSpace=T.SRGBColorSpace;t.needsUpdate=true
    tex[n]=t
   }catch(e){fails.push(n+'.webp');console.warn('贴图加载失败',n,e)}
   done++
   const p=done/names.length
   setLoad(.75+.24*p,'正在载入贴图 '+Math.round(p*100)+'%')
  }
 }
 await Promise.all(Array.from({length:Math.min(4,names.length)},worker))
}
let land,raw
try{
 setLoad(0,'正在载入校园地形 0%')
 const [j,b]=await Promise.all([getJSON('land.json'),loadTerrain()])
 land=j;raw=b
}catch(e){
 failLoad(e);throw e
}
const textureNames=[...new Set([...Object.values(land.pal).map(p=>p[1]).filter(Boolean),'Ginkgo','Ivory'])]
await loadTextures(textureNames)
setLoad(.99,'正在搭建校园…')
await new Promise(r=>requestAnimationFrame(r))
const tint={Grass:0x95ac60,Reflect:0x466577,Clay:0xf9ded6,Autumn:0xffbd47,Leaves:0xa7be74}
for(let [k,[[r,g,b],t,size,rough,kind]] of Object.entries(land.pal)){
 const color=tint[k]??((r<<16)+(g<<8)+b)
 let m=mats[k]=kind==='lit'?new T.MeshBasicMaterial({color}):new T.MeshStandardMaterial({color,map:t?texture(t):null,roughness:rough,side:T.DoubleSide})
 if(kind==='leaf'||kind==='mask'){m.alphaTest=.47;m.shadowSide=T.DoubleSide}
 if(kind==='glass'){m.transparent=true;m.opacity=.19;m.depthWrite=false}
}
mats.Autumn.map=texture('Ginkgo');mats.Autumn.color.setHex(0xffdab2);mats.Autumn.emissiveMap=mats.Autumn.map;mats.Autumn.emissive.setHex(0x9c5421)
mats.Ivory=new T.MeshStandardMaterial({map:texture('Ivory'),roughness:.48})
land.pal.Ivory=[0,0,3.2]
import {RoundedBoxGeometry} from './rounded.js'
const softBox=new RoundedBoxGeometry(1,1,1,2,.15)
const cube=new T.BoxGeometry(),cyl=new T.CylinderGeometry(.5,.5,1,16),sphere=new T.SphereGeometry(.5,8,6)
function material(k){
 if(k.isMaterial)return k
 if(mats['@'+k])return mats['@'+k]
 let m=mats[k]?.clone()||new T.MeshStandardMaterial({color:k})
 m.side=T.FrontSide
 if(m.map){
  let scale=land.pal[k][2]
  m.onBeforeCompile=s=>{s.vertexShader=s.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
  #ifdef USE_INSTANCING
    vec3 dims=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
    vMapUv *= vec2(abs(normal.x)>.5?dims.z:dims.x,abs(normal.y)>.5?dims.z:dims.y)/${scale.toFixed(2)};
  #endif`)}
  m.customProgramCacheKey=()=>'scaled'+scale
 }
 return mats['@'+k]=m
}
let batch=new Map(),group,obstacles,seed=731
const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
function start(parent){group=new T.Group();parent.add(group);obstacles=group.userData.walls=[];batch=new Map();return group}
function flush(){
 for(let [m,types] of batch)for(let [geo,list] of types){
  let mesh=new T.InstancedMesh(geo,m,list.length)
  list.forEach(([matrix,color],i)=>{mesh.setMatrixAt(i,matrix);if(color)mesh.setColorAt(i,color)})
  mesh.receiveShadow=!m.transparent;mesh.castShadow=!m.transparent&&!m.isMeshBasicMaterial;group.add(mesh)
 }
 batch.clear()
}
function wall(x,z,w,d){obstacles.push([x-w/2,z-d/2,x+w/2,z+d/2])}
const dummy=new T.Object3D(),flat=new T.MeshStandardMaterial()
function box(x,z,y,w,d,h,k='White',solid=false,a=0,geo=cube,tilt=0){
 const paint=typeof k==='number',m=paint?flat:material(k)
 if(!batch.has(m))batch.set(m,new Map())
 let list=batch.get(m);if(!list.has(geo))list.set(geo,[])
 dummy.position.set(x,y,z);dummy.rotation.set(tilt,-a,0,'YXZ');dummy.scale.set(w,h,d);dummy.updateMatrix()
 list.get(geo).push([dummy.matrix.clone(),paint?new T.Color(k):null])
 if(solid)wall(x,z,w,d)
}
const labels=new Map()
function sign(x,z,y,w,h,text,side=-1,bg='#28504c',fg='#fff6df'){
 const id=[text,bg,fg,w,h].join('/')
 if(!labels.has(id)){
  let c=document.createElement('canvas');c.width=768;c.height=max(64,Math.round(768*h/w));let ctx=c.getContext('2d')
  ctx.fillStyle=bg;ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle=fg;ctx.textAlign='center';ctx.textBaseline='middle'
  ctx.font='bold '+min(c.height*.62,685/text.length)+'px "Microsoft YaHei",sans-serif';ctx.fillText(text,384,c.height*.52)
  let t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;t.anisotropy=4
  labels.set(id,new T.MeshBasicMaterial({map:t}))
 }
 const plate=new T.Mesh(new T.PlaneGeometry(w,h),labels.get(id));plate.position.set(x,y,z);plate.rotation.y=side<0?pi:0;group.add(plate)
}
let outdoor=start(scene)
for(let [name,parts] of Object.entries(land.groups)){
 let instances=land.objects.filter(o=>o[0]===name)
 if(!instances.length)continue
 for(let [k,offset,count] of parts){
  let geo=new T.BufferGeometry(),data=new T.InterleavedBuffer(new Float32Array(raw,offset,count*5),5)
  geo.setAttribute('position',new T.InterleavedBufferAttribute(data,3,0));geo.setAttribute('uv',new T.InterleavedBufferAttribute(data,2,3));geo.computeVertexNormals()
  const mesh=new T.InstancedMesh(geo,mats[k],instances.length)
  instances.forEach(([,x,z,y,a,s],i)=>{
   dummy.position.set(x,y,z);dummy.rotation.set(0,-a,0);dummy.scale.setScalar(s);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix)
   if(k==='Bark')wall(x,z,.37*s,.37*s)
  })
  mesh.castShadow=!['Fallen','Surround'].includes(name)&&k!=='Grass';mesh.receiveShadow=true;scene.add(mesh)
 }
}
for(let [x,z,w,d] of [[-82,-145,17,.8],[-96,-143,52,2],[-30,-143,52,2],[-102,-122,7.5,7.5],[-94,-118,3,3],[-51,-18,5,31],[-51,23,5,31],[-101,-104,14,.45]])wall(x,z,w,d)
for(let x of [-120,-102,-91])for(let s of [-1,1])wall(x,-64+s*((x+130)*17/46+2.11),4.3,1.12)
for(let i=0;i<8;i++)for(let s of [-1,1])wall(-125+3*i,-114+s*1.48,.22,.22)
for(let [x,z] of [[-66,-131],[-66,-109],[-57,-130],[-86,-78],[-87,-47],[-135,-79],[-133,-45],[-49,-46],[-49,43],[-48,63],[-80,-11]])wall(x,z,.15,.15)
for(let z of [-55,55])for(let x of [-3.66,3.66])wall(x,z,.13,.13)
for(let [x,z] of [[42,-107],[63,-104],[63,-140]])for(let i of [-1,1])wall(x,z+i*15.9,.29,.37)
for(let s of [-1,1])wall(-63+s*8.3,-143,2.46,2.4)
flush()
const H=4.1,base=.14
const wings=[
 ['教学楼',-106,-94,pi,7,6,'class'],['综合楼',-106,-36,0,7,6,'read'],['行政楼',-72,-65,pi/2,2,9,'history'],
 ['实验楼',-146,-65,pi/2,5,6,'lab'],['学生公寓',-63,6,pi/2,8,6,'dorm'],['图书馆',-70,66,pi/2,6,3,'books'],['来哥堂',-32,-111,-pi/2,5,3,'hall'],['体育馆',2,-102,pi,6,3,'sports']
].map(([name,x,z,a,n,f,type],i)=>({name,x,z,a,n,f,type,i,r:n*4+3,c:cos(a),s:sin(a),levels:[],doors:[],local:(u,v)=>[(u-x)*cos(a)+(v-z)*sin(a),(v-z)*cos(a)-(u-x)*sin(a)],world:(u,v)=>[x+u*cos(a)-v*sin(a),z+v*cos(a)+u*sin(a)]}))
const ground=0xdccfba,oak=0xba8055,steel=0x839398,frame=0xe2e5de,slat=0x986646,shade=0x584138,black=0x273138,plaster=0xf6f1e7
function door(b,z,side){
 for(let s of [-1,1]){
  let leaf=new T.Group();group.add(leaf);leaf.position.set(s*.62,1.37,z);b.doors.push({leaf,s,z})
  for(let [x,y,w,h,k] of [[0,0,1.20,2.7,'Pane'],[-.585,0,.066,2.72,black],[.585,0,.066,2.72,black],[0,1.32,1.22,.07,black],[0,-1.23,1.22,.28,black],[0,-.1,1.22,.08,steel],[-s*.46,-.06,.042,.72,0xe5c792]]){
   let mesh=new T.Mesh(cube,typeof k==='number'?material(k):mats[k]);mesh.position.set(x,y,0);mesh.scale.set(w,h,w===.042?.18:.048);leaf.add(mesh)
  }
 }
 box(0,z,2.8,2.65,.4,.14,black)
 for(let s of [-1,1])box(s*1.27,z,1.4,.09,.38,2.8,black,true)
 box(0,z+side*1.14,3.26,6.5,2.78,.18,'White')
 box(0,z+side*2.46,3.32,6.54,.16,.54,0x623d34)
 sign(0,z+side*2.55,3.32,3,.49,b.name.split('').join('  '),side,'#623d34')
 for(let i of [-1,1])box(i*2.86,z+side*2,1.59,.22,.22,3.18,steel,true,0,cyl)
}
function pane(x,z,y,w,h,div,clear=false){
 box(x,z,y,w,.035,h,clear?'Pane':'Reflect')
 if(abs(z)>6)for(let i of [-1,1]){
  box(x+i*(w/2-.022),z,y,.051,.48,h,frame)
  box(x,z,y+i*(h/2-.018),w,.48,.043,frame)
 }
 for(let i=0;i<=div;i++)box(x-w/2+w*i/div,z,y,.052,.11,h,frame)
 for(let i of [-.5,.22,.5])box(x,z,y+h*i,w,.11,.055,frame)
}
function shell(b){
 let root=b.root=start(scene);root.position.set(b.x,base,b.z);root.rotation.y=-b.a
 let {r,f,n}=b
 for(let j=0;j<f;j++){
  let y=j*H
  for(let s of [-1,1]){
   box(s*(r-.16),0,y+2.05,.32,14,H,'Clay')
   box(s*(r-.34),0,y+1.95,.05,13.5,3.9,plaster)
   let z=s*6.84
   box(0,z,y+3.62,2*r-.64,.32,.96,'Clay')
   box(0,z+s*.17,y+3.25,2*r,.14,.2,'Pale')
   for(let c=-n;c<=n;c++){
    let x=c*4,entry=!j&&c===0&&(s<0||b.i===2)
    if(entry){
     door(b,z,s);box(x,z,y+2.99,4,.32,.31,'Clay')
     for(let v of [-1,1])box(x+v*1.28,z,y+1.4,.13,.32,2.8,black)
    }
    else{
     box(x,z,y+.49,4,.32,.98,'Clay')
     pane(x,z,y+2.06,2.56,2.16,3,true)
     box(x,z,y+.95,2.76,.54,.095,'White')
    }
    for(let t of [-1,1])box(x+t*1.64,z,y+2.06,.72,.32,2.16,'Clay')
   }
   for(let t of [-1,1])box(t*(r-.66),z,y+1.57,.68,.32,3.14,'Clay')
  }
  // Slab has an opening exactly matching the stair run
  if(!j)box(0,0,-.082,2*r,14,.164,'Ivory')
  else{
   box(1.5,0,y-.11,2*r-3,13.5,.22,'Ivory')
   box(-r+1.5,-4.37,y-.11,3,4.76,.22,'Ivory')
   box(-r+1.5,6.04,y-.11,3,1.42,.22,'Ivory')
  }
  if(j<f-1)for(let i=0;i<24;i++){
   box(-r+1.68,-2+(i+.5)*.305,y+(i+1)*H/24-.1,2.59,.309,.2,b.i===1||b.i===5?'Teak':'Class')
  }
 }
 box(0,0,H*f,2*r+.55,14.54,.34,'White')
 for(let s of [-1,1]){
  box(0,s*6.9,H*f+.51,2*r,.24,.8,'Clay');box(0,s*6.9,H*f+.95,2*r+.12,.36,.1,'White')
  box(s*(r-.1),0,H*f+.51,.22,14,.8,'Clay')
  box(s*(r-4),1,H*f+.88,4.2,5.3,1.58,'Base')
 }
 if(b.i===2){
  for(let side of [1,-1]){
   for(let i=-9;i<=9;i++){
    let a=i*pi/19
    let x=3.6*sin(a),z=side*(6.99+3.15*cos(a))
    for(let j=1;j<f;j++){
     box(x,z,j*H+2,.62,.15,3,'Reflect',false,-a*side)
     for(let h of [.3,3.75])box(x,z+side*.035,j*H+h,.641,.31,.71,'White',false,-a*side)
     for(let h of [1.47,2.62])box(x,z+side*.094,j*H+h,.64,.09,.06,frame,false,-a*side)
     box(x,z+side*.09,j*H+2,.042,.1,3,frame)
    }
    if(i%4===0&&abs(i)>2)box(x,z,1.95,.32,.32,3.9,'Clay',true,0,cyl)
   }
   for(let i=0;i<24;i++)box(0,side*7,H*f+.88+i*.16,2*Math.sqrt(16-(i*.16)**2),.7,.167,'White')
  }
 }
 if(b.i===1)for(let i=0;i<6;i++)sign(r-1.18,-7.03,H*f-2-i*1.7,1.3,1.6,'复兴高级中学'[i],-1,'#913f34','#ffe6bc')
 flush()
}
wings.forEach(shell)

const palette=[0x953d2e,0xc9a469,0x235162,0xd9dbcf,0x2f3c50,0x638074,0x914f3d,0xebe2c6,0x62768a]
function plant(x,z,y,s){
 box(x,z,y+.13*s,.3*s,.3*s,.26*s,frame,false,0,cyl)
 for(let j=0;j<10;j++)box(x+sin(j*2.4)*.15*s,z+cos(j*2.4)*.15*s,y+(.38+random()*.14)*s,.16*s,.1*s,.5*s,j%2?0x306343:0x538453,false,-j*2.4,sphere,.88)
}
function shelf(x,z,num,rows=5,dense=false){
 const w=num*.89
 wall(x,z,w,.43)
 box(x,z,.055,w,.4,.11,shade)
 for(let j=0;j<=num;j++)box(x-w/2+.89*j,z,.1+rows*.256,.043,.42,rows*.512,oak)
 for(let i=0;i<=rows;i++){
  let y=.11+.512*i
  box(x,z,y,w,.425,.039,oak)
  if(i===rows)break
  for(let j=0;j<num;j++){
   let l=x-w/2+j*.89+.05
   if(!dense&&random()<.25){if(random()<.42)plant(l+.38,z,y+.02,.65);continue}
   let count=dense?12:2+Math.floor(random()*8)
   for(let k=0;k<count;k++){
    let h=.24+.18*random(),xx=l+k*.064
    box(xx,z,y+.02+h/2,.056,.273,h,palette[Math.floor(random()*9)])
    if(k%3===1)box(xx,z,y+.094,.056,.277,.019,0xf3dfba)
   }
  }
 }
}
function table(x,z,w,d,h=.76,k=oak){
 box(x,z,h-.04,w,d,.08,k,true)
 for(let i of [-1,1])for(let j of [-1,1])box(x+i*(w/2-.082),z+j*(d/2-.082),h*.48,.052,.052,h*.94,steel)
}
function chair(x,z,s=1,soft=false,across=false){
 const color=soft?0x48747e:0xba8050
 box(x,z,.456,.49,.46,.077,color,true)
 if(across)box(x+s*.212,z,.69,.063,.49,.42,color)
 else box(x,z+s*.212,.69,.49,.063,.42,color)
 for(let i of [-1,1])for(let j of [-1,1])box(x+i*.195,z+j*.17,.218,.042,.042,.435,shade)
}
function lounge(x){
 for(let s of [-1,1]){
  const z=2.54+s*1.48
  box(x,z,.24,2.63,.89,.36,0x607180,true,0,softBox)
  for(let i=-1;i<=1;i++)box(x+i*.81,z,.47,.799,.79,.16,0x8495a4,false,0,softBox)
  for(let v of [-1,1]){
   box(x+v*.625,z+s*.38,.74,1.225,.24,.75,0x748492,false,0,softBox,.1*s)
   if(s===v)box(x+v*.895,z+s*.15,.76,.43,.17,.44,0xb5b9ae,false,s*.24,softBox,.18*s)
  }
  for(let i of [-1,1])box(x+i*1.25,z,.5,.16,.91,.46,0x728393,false,0,softBox)
 }
 table(x,2.54,1.62,.81,.48)
 box(x-.27,2.54,.515,.37,.25,.065,0x345462,false,.3)
 plant(x+.52,2.53,.48,.8)
}
function reading(x,idx,kind){
 if(kind==='study'){
  for(let i of [-1,1]){
   const u=x+1.59*i
   table(u,2,1.25,4,.76,0xbacacf)
   for(let s of [-1,1])for(let j=0;j<4;j++)chair(u+s*.93,j*1.04+.45,s,false,true)
  }
  for(let i=0;i<6;i++){
   let u=x-2.7+i*1.08
   box(u,6,.58,1.04,.48,1.15,0xe0b024,true);box(u,5.75,.61,.95,.04,.91,0x865d18)
   box(u,5.62,.58,1.04,.32,.05,0xe5b229)
   for(let h of [.19,.61])for(let b=0;b<6;b++)box(u-.38+b*.083,5.62,h+.17,.07,.24,.29+random()*.046,palette[Math.floor(random()*9)])
  }
  return
 }
 shelf(x,6.12,7,2,true)
 if(idx%2===0){
  shelf(x,4.5,7,6)
  for(let s of [-1,1]){
   let a=x+1.86*s
   box(a,1.76,.737,1.44,1.44,.088,plaster,true,0,cyl);box(a,1.76,.36,.17,.17,.72,steel,false,0,cyl)
   for(let j of [-1,1]){
    let z=1.76+j*1.16
    box(a,z,.33,.87,.87,.45,0x486974,true,0,cyl)
    box(a,z,.57,.79,.79,.12,0x658795,false,0,cyl)
    for(let k=-3;k<=3;k++)box(a+.37*sin(k*.43),z+j*.37*cos(k*.43),.67,.21,.16,.69,0x507781,false,-j*k*.43,softBox)
   }
   plant(a,1.76,.79,.69)
  }
 }else{
  lounge(x);plant(x+2.68,4.18,0,2.2);wall(x+2.68,4.18,.55,.55)
  for(let s of [-1,1])table(x+s*2.11,2.5,.71,.71,.56)
 }
}
function room(x,k,i){
 if(['read','books','study'].includes(k)){reading(x,i,k);return}
 if(k==='hall'){
  for(let u=-2;u<=2;u++)for(let v=0;v<5;v++)chair(x+u*.87,.44+v*.88,-1,true)
  box(x,5.94,.16,7,1.33,.32,'Teak',true);sign(x,6.54,2.28,6.3,2.68,'来 哥 堂　 ·　 复 兴 讲 坛',-1,'#832e28')
 }else if(k==='dorm'){
  for(let s of [-1,1])for(let z of [.6,4.42]){
   let u=x+s*2.61
   for(let h of [.53,2.09]){
    box(u,z,h,1.14,2.14,.16,0x66879c)
    box(u,z-.76,h+.15,.86,.4,.15,plaster)
   }
   for(let j of [-1,1])for(let v of [-1,1])box(u+j*.56,z+v*1.06,1.22,.065,.065,2.44,steel)
   wall(u,z,1.22,2.23);table(x+s*1.22,z,1.19,.72)
  }
 }else if(k==='history'||k==='office'){
  if(k==='history'){
   sign(x,6.42,2.12,6.95,2.61,'复 兴　·　求 真',-1,'#843b31')
   for(let s of [-1,1]){
    box(x+s*2,2,.44,1.52,3.6,.88,'Oak',true)
    for(let j=0;j<4;j++)box(x+s*2,.8+j*.8,.925,.92,.54,.07,j%2?0xa64c40:ground)
    box(x+s*2,2,1.15,1.5,3.56,.56,'Pane')
   }
  }else{lounge(x);shelf(x,6,7,5);table(x-2.76,1.75,1.52,.83);chair(x-2.76,2.42)}
 }else{
  box(x,6.44,1.95,6.44,.11,1.58,frame,true)
  sign(x,6.376,1.95,6.32,1.46,k==='lab'?'实 验 室　｜　观察　假设　验证':'求 真　　笃 学　　自 强　　创 新',-1,'#234941')
  table(x,5.19,1.79,.67,1)
  if(k==='lab'){
   for(let s of [-1,1])for(let j=0;j<3;j++){
    let a=x+1.95*s,z=j*1.81
    table(a,z,2.45,.9,.89,black);chair(a,z-.61,-1)
    for(let i=0;i<4;i++)box(a+.29*i,z,1.02,.11,.11,.26,i%2?0x76b6b7:frame,false,0,cyl)
   }
  }else{
   for(let n=-2;n<=2;n++)for(let j=0;j<4;j++){
    let a=x+n*1.32,z=j*1.26+.04
    table(a,z,.77,.5);chair(a,z-.45,-1)
    if(random()>.5)box(a,z,.779,.33,.24,.035,random()>.5?plaster:0x5e8579,false,random()*.25)
   }
  }
 }
}
function buildLevel(b,j){
 if(b.levels[j])return b.levels[j]
 const g=b.levels[j]=start(b.root);g.position.y=H*j
 const {r,n,i,type}=b
 let k=type
 if(type==='history'&&j>0)k='office'
 if(type==='read'&&j>0)k=['study','class','read'][j%3]
 if(type==='books'&&j===2)k='study'
 const open=['read','books','sports'].includes(k)
 // continuous hallway and stairwell with a returning walkway
 box(-r+5.47,2.1,1.94,.16,9.06,3.88,plaster,true)
 for(let s of [-1,1])box(s*(r-.42),0,.57,.12,13.29,1.14,ground)
 for(let q=0;q<Math.floor((2*r-.84)/.25);q++)box(-r+.48+q*.25,-4.56,3.66,.106,4.12,.23,slat)
 box(0,-4.57,3.8,2*r-.65,4.22,.09,shade)
 for(let u=-r+2;u<r;u+=3.76)box(u,-4.62,3.54,.32,.32,.065,'Lit',false,0,cyl)
 if(i===1||i===5){
  box(2.55,2.16,3.851,2*r-6,8.95,.035,shade)
  for(let z=-2.16;z<6.58;z+=.286)box(2.55,z,3.72,2*r-6,.107,.23,slat)
 }
 if(j<b.f-1){
  for(let x of [-r+.52,-r+2.91]){
   for(let h of [1,.1])box(x,1.66,2.05+h,.068,8.39,.069,steel,false,0,cube,-Math.atan(H/7.32))
   box(x,1.66,2.6,.048,8.38,.82,'Pane',false,0,cube,-Math.atan(H/7.32))
   for(let v=0;v<=6;v++)box(x,-2+v*1.22,v*H/6+.5,.055,.055,1,steel)
  }
 }
 wall(-r+2.99,1.66,.09,7.32)
 if(j===b.f-1){box(-r+1.71,-2.04,.58,2.55,.1,1.16,'Pane',true);box(-r+1.71,-2.04,1.19,2.6,.11,.06,steel)}
 // upper flights entered through a gap on the side
 
 if(j===b.f-1)box(-r+3,1.66,.58,.07,7.32,1.16,'Pane')
 for(let s of [-1,1]){
  let z=s*6.65
  box(0,z,3.5,2*r-.71,.073,.735,plaster)
  for(let c=-n;c<=n;c++){
   let x=4*c
   if(j||c||s>0&&b.i!==2){
    box(x,z,.481,4,.069,.96,ground)
    box(x,z-s*.05,.962,4,.058,.046,shade)
    box(x,z-s*.05,.063,4,.052,.125,0x746e60)
   }
   for(let v of [-1,1]){
    let width=.72+(abs(c)===n&&v*c>0?.62:0),u=x+v*(1.28+width/2)
    box(u,z,2.05,width,.07,2.18,plaster)
    if(!j&&!c&&(s===-1||b.i===2))box(u,z,.48,width,.07,.96,ground)
    if(abs(c)===n&&v*c>0)box(u+v*.35,z,.48,.58,.07,.96,ground)
   }
  }
 }
 if(k==='sports'){
  box(2.65,2,.011,2*r-6.21,8.57,.022,'Teak')
  for(let i=-3;i<=3;i++){
   let x=2.65+i*6.1
   table(x,2,2.74,1.53,.76,0x235580);box(x,2,.847,.03,1.63,.17,frame)
   box(x,2,.762,2.73,.025,.004,frame)
  }
 }
 for(let m=0;m<n;m++){
  let x=-r+9.7+m*8
  for(let s of [-1,1])box(x+s*1.44,2,3.55,.31,4,.09,'Lit')
  if(k==='sports'||(i===2&&!j))continue
  if(!open){
   if(m)box(x-4,2.13,1.94,.145,9.09,3.88,plaster,true)
   box(x+.94,-2.44,.55,6.02,.18,1.1,ground,true)
   box(x+.94,-2.44,3.38,6.02,.18,.98,plaster)
   box(x-3.84,-2.44,1.94,.32,.18,3.88,plaster,true)
   pane(x+.94,-2.44,1.98,5.95,1.78,5,true)
   box(x+.94,-2.55,.63,5.97,.072,.7,0x95a8ad)
   box(x-2.88,-2.44,3.26,1.64,.2,1.24,plaster)
   for(let v of [-3.67,-2.09])box(x+v,-2.44,1.35,.086,.23,2.7,shade)
   if(m%2===0){
    let u=x-1.71
    box(u,-2.61,1.56,.56,.16,1.01,0x842b27)
    sign(u,-2.698,1.56,.5,.93,'消 防 栓',-1,'#972f26')
   }
   sign(x-2.87,-2.56,2.96,1.38,.36,({class:'教室',lab:'实验室',dorm:'寝室',study:'自习室',office:'办公室',history:'校史展厅',hall:'报告厅'})[k]+'  '+(100*(j+1)+m+1))
  }else{
   box(x-3.85,-2.35,1.95,.34,.44,3.9,oak,true)
   box(x-3.85,-2.35,.56,.39,.48,1.12,ground)
  }
  if(i===2&&!j&&m===0)continue
  room(x,k,m)
 }
 if(i===2&&!j){room(6,'history',1);shelf(-3.5,5.94,3,5);plant(-3.4,1.3,0,2)}
 if(j>0){box(0,-6.61,1.82,2.2,.13,1.46,oak);sign(0,-6.527,1.82,2.13,1.37,(j+1)+' F',1,'#6c4636')}
 
 // soft grounding, window light and contact shading baked into a local floor overlay
 let c=document.createElement('canvas');c.width=Math.round(r*28);c.height=196
 let ctx=c.getContext('2d')
 for(const [x,z,X,Z] of obstacles){
   let w=(X-x)*14,d=(Z-z)*14
   ctx.shadowBlur=min(14,3+Math.min(w,d)*.67);ctx.shadowColor='rgba(29,20,9,.65)';ctx.fillStyle='rgba(43,28,15,.21)'
   ctx.fillRect(14*(r+x),14*(7+z),w,d)
 }
 ctx.shadowBlur=0
 for(let s of [-1,1]){
  let grad=ctx.createLinearGradient(0,s>0?192:4,0,s>0?171:25)
  grad.addColorStop(0,'rgba(42,29,15,.4)');grad.addColorStop(1,'rgba(42,29,15,0)')
  ctx.fillStyle=grad;ctx.fillRect(0,s>0?171:3,c.width,22)
 }
 if(j)ctx.clearRect(0,69,42,104)
 let tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace
 let occlusion=new T.Mesh(new T.PlaneGeometry(r*2,14),new T.MeshBasicMaterial({map:tex,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}))
 occlusion.rotation.x=-pi/2;occlusion.position.y=.005;g.add(occlusion)
 if(i===1||i===5||i===0){
  for(let x=-r+4;x<=r-2;x+=8){
   if(Math.abs(x)<2)continue
   plant(x,-6.11,0,1.88);wall(x,-6.11,.48,.48)
  }
 }
 flush();return g
}


const pos={x:-113,z:-64,y:base},radius=.255
let active=null,floor=0,ramp=null,yaw=0,pitch=.09,tour=-1,elapsed=0,mode=0,selected=-1,nowAt='',dirty=true
const stops=[
 ['银杏庭院','A 字花园 · 红砖与秋叶',-117,-60,1.52,.19],
 ['校门','上海市复兴高级中学',-71,-151,-.58,.06],
 ['运动场','从跑道遥望行政楼',2,-49,-1.86,.12],
 ...wings.map((b,i)=>[b.name,['木格栅长廊 · 临窗教室','开放书墙 · 沙发阅读区','校史展厅 · 弧形窗塔','实验台 · 探究教室','宿舍 · 书桌与床铺','图书书墙 · 自习室','来哥堂 · 报告厅','乒乓活动区'][i],...b.world(0,-12),-b.a,.12,b]),
 ['阅读客厅','参考视频 01:46 至 01:54',...wings[1].world(-9.4,-.82),-.66,-.045,wings[1],0],
 ['教学长廊','参考视频 00:46',...wings[0].world(-17,-4.55),-pi/2,-.045,wings[0],0],
 ['窗边自习室','参考视频 02:12',...wings[5].world(-9.27,-1.97),-pi/2+.014,-.03,wings[5],2],
 ['开放书墙','参考视频 01:31 至 01:46',...wings[1].world(-21.32,-1.85),.06,.02,wings[1],0]
]
const route=[1,2,0,3,12,4,11,14,5,6,8,13,9,10,7]
function display(i){
 selected=i
 let [title,desc]=stops[i]
 $('#name').textContent=title;$('#info').textContent=desc;$('#num').textContent='FUXING   /   '+String(i+1).padStart(2,'0')
}
function setInside(b,j=0){
 if(active===b&&floor===j&&b?.levels[j])return
 if(active)for(let g of active.levels)if(g)g.visible=false
 active=b;floor=j
 if(b){
  buildLevel(b,j).visible=true
  for(let i of [j-1,j+1])if(i>=0&&i<b.f)buildLevel(b,i).visible=true
 }
 dirty=true;updateDeck()
}
function updateDeck(){
 let deck=$('#deck');deck.replaceChildren();deck.hidden=!active
 if(!active)return
 for(let i=0;i<active.f;i++){
  let btn=document.createElement('button');btn.textContent=(i+1)+'F';btn.className=i===floor?'on':''
  btn.onclick=()=>{stopTour();goFloor(active,i)}
  deck.append(btn)
 }
}
function goFloor(b,i){
 ramp=null;setInside(b,i);[pos.x,pos.z]=b.world(0,-4.59);pos.y=base+i*H;yaw=-b.a;pitch=0
 display(b.i+3);if(i)$('#name').textContent=b.name+' · '+(i+1)+'F'
}
function teleport(i){
 let [,desc,x,z,angle,tilt,b,j]=stops[i]
 ramp=null;Object.assign(pos,{x,z,y:base+(j||0)*H});yaw=angle;pitch=tilt;setInside(j==null?null:b,j||0);display(i);dirty=true
 if(b&&j==null)buildLevel(b,0).visible=true
}
function blocked(u,v,walls){return walls.some(([l,d,r,t])=>u>l-radius&&u<r+radius&&v>d-radius&&v<t+radius)}
function moveStep(x,z){
 if(x< -164||x>71||z< -169||z>91||blocked(x,z,outdoor.userData.walls))return
 let entering=null
 for(let b of wings){
  let [u,v]=b.local(x,z),a=abs(u),d=abs(v)
  if(a>b.r+.6||d>11)continue
  if(blocked(u,v,b.root.userData.walls))return
  if(d>7.31||a>b.r+.29)continue
  if(a>b.r-.64&&d<7.25)return
  if(abs(d-6.84)<.485&&(floor>0||a> .965||(v>0&&b.i!==2)))return
  if(d<6.84){
   entering=b
   let g=buildLevel(b,floor)
   if(blocked(u,v,ramp===null?g.userData.walls:b.levels[ramp].userData.walls))return
   if(u<-b.r+2.98&&v>=-2&&v<=5.32&&ramp===null){
    const [,before]=b.local(pos.x,pos.z)
    if(before>5.32&&floor>0)ramp=floor-1
    else if(before<=-2&&floor<b.f-1)ramp=floor
    else if(floor===b.f-1)return
   }
   if(ramp!==null){
    if(v>5.32||v< -2){
     let j=ramp+(v>5.32?1:0);ramp=null;setInside(b,j);pos.y=base+j*H;display(b.i+3)
    }else pos.y=base+H*(ramp+(v+2)/7.32)
   }
  }
 }
 pos.x=x;pos.z=z
 if(entering!==active){
  if(entering)display(entering.i+3)
  setInside(entering);pos.y=base;ramp=null
 }
}
function walk(dx,dz){
 let n=Math.ceil(hypot(dx,dz)/.065)
 for(let i=0;i<n;i++){if(dx)moveStep(pos.x+dx/n,pos.z);if(dz)moveStep(pos.x,pos.z+dz/n)}
}
function updateWorld(dt){
 let nearest=0,dist=1e6
 if(!active)stops.slice(0,11).forEach(([,label,x,z],i)=>{let d=hypot(x-pos.x,z-pos.z);if(d<dist){nearest=i;dist=d}})
 if(!active&&selected!==nearest&&tour===-1&&hypot(pos.x-stops[selected][2],pos.z-stops[selected][3])>5)display(nearest)
 for(let b of wings){
  let [x,z]=b.local(pos.x,pos.z)
  const near=abs(x)<b.r+7&&abs(z)<22
  if(near&&!b.levels[0]){buildLevel(b,0);dirty=true}
  if(b!==active&&b.levels[0]&&b.levels[0].visible!==near){b.levels[0].visible=near;dirty=true}
  for(let {leaf,s,z:v} of b.doors){
   let open=!floor&&abs(x)<2.38&&abs(z-v)<3.55
   leaf.position.x+=(s*(open?1.93:.62)-leaf.position.x)*min(1,dt*12)
  }
 }
}
const moods=[['晴日',0x548ccc,0xfff4df,0xffeed2,2.36,2.32,.0049],['黄昏',0x776e96,0xf1a77b,0xffab67,1.58,2.59,.006],['梅雨',0x8597a7,0xc2cbd1,0xd4e3eb,1.98,.53,.011],['晚自习',0x131f3b,0x414d62,0xb5ceff,.43,.42,.008]]
function lighting(i){
 mode=i;const [name,top,bottom,light,h,d,fog]=moods[i]
 let u=skyDome.material.uniforms;u.top.value.setHex(top);u.bottom.value.setHex(bottom);u.light.value.setHex(light).multiplyScalar(i===3?.04:1)
 sky.intensity=h;sun.intensity=d;sun.color.setHex(light);scene.fog.color.setHex(bottom);scene.fog.density=fog
 $('#mode span').textContent=name;$('#mode').title=name+' · 切换光照';dirty=true
}
let lastX=Infinity,lastZ=Infinity,lastY=Infinity,insideLight=new T.PointLight(0xffebcb,0,13,1.65)
scene.add(insideLight)
function draw(dt){
 updateWorld(dt)
 cam.position.set(pos.x,pos.y+1.62,pos.z)
 cam.rotation.set(pitch,yaw+pi,0,'YXZ')
 skyDome.position.copy(cam.position)
 // softly lit corridors, local shadow focus
 insideLight.intensity=active?(mode===3?28:14):0;insideLight.position.set(pos.x,pos.y+3.14,pos.z)
 if(dirty||hypot(pos.x-lastX,pos.z-lastZ,pos.y-lastY)>9){
  lastX=pos.x;lastZ=pos.z;lastY=pos.y
  sun.target.position.set(lastX,lastY,lastZ);sun.position.set(lastX-48,lastY+(mode===1?28:79),lastZ-52)
  rend.shadowMap.needsUpdate=true;dirty=false
 }
 rend.render(scene,cam)
}
let keys=new Set(),joy=[0,0],pointer,stickId
function stopTour(){tour=-1;$('#tour label').textContent='自动导览';$('#tour').classList.remove('on')}
function next(){elapsed=0;tour++;if(tour>=route.length){stopTour();return}teleport(route[tour]);$('#tour label').textContent='停止 '+(tour+1)+' / '+route.length;$('#tour').classList.add('on')}
$('#tour').onclick=()=>tour<0?next():stopTour()
const panel=$('aside')
function close(){panel.hidden=true}
$('#close').onclick=close
function menu(html){
 stopTour();panel.hidden=false;$('#content').innerHTML=html;panel.scrollTop=0
}
$('#map').onclick=()=>{
 if(!panel.hidden&&$('#plan'))return close()
 menu('<h2>校园地图</h2><div id="plan"><strong></strong></div><div id="links"></div>')
 const pct=(x,z)=>'left:'+((x+170)/253*100)+'%;top:'+((100-z)/277*100)+'%;'
 for(let b of wings){
  let el=document.createElement('i');el.style.cssText=pct(b.x,b.z)+'width:'+(abs(b.c)>.5?2*b.r:14)/2.53+'%;height:'+(abs(b.c)>.5?14:2*b.r)/2.77+'%;';$('#plan').append(el)
 }
 let me=document.createElement('u');me.style.cssText=pct(pos.x,pos.z);$('#plan').append(me)
 stops.forEach(([title],i)=>{let el=document.createElement('button');el.className=i===selected?'on':'';el.innerHTML='<em>'+String(i+1).padStart(2,'0')+'</em>'+title;el.onclick=()=>{close();teleport(i)};$('#links').append(el)})
}
$('#help').onclick=()=>{
 menu('<h2>漫游指南</h2><p>电脑用 WASD 或方向键行走，按住 Shift 快走。拖动环顾，滚轮变焦。手机默认横屏，左下摇杆行走，另一只手滑动画面环顾。</p><p>靠近有楼名的正门即可开门。进入后，点楼层数字换层，也可走楼梯。校园地图可直达室内。自动导览中移动或拖动即可停止。</p><p>太阳图标切换晴日、黄昏、梅雨阴天和晚自习。摄影可隐藏界面并保存当前画面。</p><p>以上海市复兴高级中学更名前风貌为参考。建筑尺寸、房间布局和展陈经过艺术重构。</p>')
}
$('#mode').onclick=()=>{lighting((mode+1)%4);toast(moods[mode][0])}
function photo(v){close();stopTour();document.body.classList.toggle('clean',v);$('#hidebar').hidden=!v}
$('#photo').onclick=()=>photo(true);$('#exit').onclick=()=>photo(false)
$('#save').onclick=()=>{draw(0);canvas.toBlob(blob=>{let a=document.createElement('a');a.download='复兴-'+stops[selected][0]+'.jpg';a.href=URL.createObjectURL(blob);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)},'image/jpeg',.96)}
let timer
function toast(s){clearTimeout(timer);$('#hint').textContent=s;$('#hint').style.opacity=1;timer=setTimeout(()=>$('#hint').style.opacity=0,2600)}
addEventListener('keydown',e=>{
 if(e.code==='Escape'){close();photo(false)}
 if(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowRight','ArrowLeft'].includes(e.code))stopTour()
 keys.add(e.code)
})
addEventListener('keyup',e=>keys.delete(e.code))
addEventListener('blur',()=>{keys.clear();pointer=null;release()})
canvas.onpointerdown=e=>{stopTour();close();canvas.setPointerCapture(e.pointerId);pointer=[e.pointerId,e.clientX,e.clientY]}
canvas.onpointermove=e=>{
 if(e.pointerId!==pointer?.[0])return
 const [dx,dy]=localDelta(e.clientX-pointer[1],e.clientY-pointer[2])
 yaw+=dx*.004;pitch=clamp(pitch+dy*.003,-1.44,1.44);pointer=[e.pointerId,e.clientX,e.clientY]
}
canvas.onlostpointercapture=()=>pointer=null
canvas.onwheel=e=>{cam.fov=clamp(cam.fov+e.deltaY*.04,32,87);cam.updateProjectionMatrix()}
const lever=$('#lever')
function release(){stickId=null;joy=[0,0];$('#stick').style.transform=''}
lever.onpointerdown=e=>{stopTour();lever.setPointerCapture(e.pointerId);stickId=e.pointerId;lever.onpointermove(e)}
lever.onpointermove=e=>{
 if(stickId!==e.pointerId)return
 let r=lever.getBoundingClientRect(),[x,y]=localDelta(e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2),limit=(r.width-36)/2,n=max(limit,hypot(x,y))
 joy=[x/n,-y/n];$('#stick').style.transform='translate('+limit*joy[0]+'px,'+-limit*joy[1]+'px)'
}
lever.onlostpointercapture=release
addEventListener('resize',()=>{pointer=null;release()})
let prev=performance.now()
const key=(x,y)=>Number(keys.has(x)||keys.has(y))
function loop(t){
 let dt=min(.105,(t-prev)/1000);prev=t
 if(tour>=0){
  elapsed+=dt
  yaw=stops[route[tour]][4]+.32*cos(elapsed*pi/7)
  if(elapsed>7)next()
 }else if(panel.hidden){
  let f=key('KeyW','ArrowUp')-key('KeyS','ArrowDown')+joy[1],r=key('KeyD','ArrowRight')-key('KeyA','ArrowLeft')+joy[0]
  let d=dt*(key('ShiftLeft','ShiftRight')?6.45:3.24)/max(1,hypot(f,r))
  if(f||r)walk((f*sin(yaw)-r*cos(yaw))*d,(f*cos(yaw)+r*sin(yaw))*d)
 }
 draw(dt);requestAnimationFrame(loop)
}
if(fails.length)console.warn(fails)
try{lighting(0);teleport(0);draw(.1)}catch(e){failLoad(e);throw e}
setLoad(1,'进入校园…')
await sleep(160)
$('#load').hidden=true
timer=setTimeout(()=>$('#hint').style.opacity=0,6800);requestAnimationFrame(loop)
