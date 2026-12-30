// QA fake API for the Craves app. node server.js [port]
const http=require('http'),fs=require('fs'),path=require('path');
const ids=require('./ids');
const ctx={ids,scenario:process.env.SCENARIO||'normal',state:{},
  // iso(minutesFromNow)
  iso:(m=0)=>new Date(Date.now()+m*60000).toISOString(),
  day:(d=0)=>new Date(Date.now()+d*864e5+5.5*36e5).toISOString().slice(0,10),
  img:n=>`http://${process.env.IMG_HOST||'10.0.2.2'}:${port}/img/${n}`,
  err:(status,code,message)=>({__status:status,code,message,timestamp:new Date().toISOString()})};
const port=Number(process.argv[2]||4010);
const mods=['advanced','base','browse','account','chef'];
function load(){const out=[];for(const m of mods){const f=path.join(__dirname,m+'.js');if(!fs.existsSync(f))continue;delete require.cache[require.resolve(f)];try{for(const r of require(f)(ctx))out.push([...r,m]);}catch(e){console.error('LOAD',m,e);}}return out;}
let routes=load();
const compile=p=>p instanceof RegExp?p:new RegExp('^'+p.replace(/:[A-Za-z]+/g,'([^/]+)')+'$');
const log=fs.createWriteStream(path.join(__dirname,'requests.log'),{flags:'a'});
const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://x');const chunks=[];
  req.on('data',c=>chunks.push(c));
  req.on('end',async()=>{
    const send=(s,b,h={})=>{const buf=Buffer.isBuffer(b)?b:Buffer.from(b===undefined?'':JSON.stringify(b));res.writeHead(s,{'content-type':Buffer.isBuffer(b)?'image/jpeg':'application/json',...h});res.end(buf);};
    if(u.pathname.startsWith('/img/')){const f=path.join(__dirname,'img',path.basename(u.pathname));return fs.existsSync(f)?send(200,fs.readFileSync(f),{'content-type':f.endsWith('.png')?'image/png':'image/jpeg'}):send(404,{});}
    let body={};try{body=JSON.parse(Buffer.concat(chunks).toString()||'{}');}catch{}
    if(u.pathname==='/__qa'){for(const[k,v]of u.searchParams)k==='scenario'?ctx.scenario=v:ctx[k]=v;if(u.searchParams.has('reset'))ctx.state={};routes=load();return send(200,{scenario:ctx.scenario,routes:routes.length});}
    if(u.pathname==='/debug/role')return send(200,{role:process.env.ROLE||'CUSTOMER'});
    // The driver posts a command and waits for the app's answer.
    if(u.pathname==='/__cmd'){if(req.method==='POST'){ctx.cmdId=(ctx.cmdId||0)+1;ctx.cmd={...body,id:ctx.cmdId};ctx.did=null;const id=ctx.cmdId;for(let i=0;i<120;i++){if(ctx.did&&ctx.did.id===id)return send(200,ctx.did);await new Promise(f=>setTimeout(f,50));}ctx.cmd=null;return send(200,{ok:false,why:'app does not answer'});}const c=ctx.cmd||{};ctx.cmd=null;return send(200,c);}
    if(u.pathname==='/__did'){ctx.did=body;return send(200,{});}
    if(u.pathname==='/__nav'){if(req.method==='POST'){ctx.nav=body;return send(200,body);}const n=ctx.nav||{};ctx.nav=null;return send(200,n);}
    const r=routes.find(([m,p])=>m===req.method&&compile(p).test(u.pathname));
    let status=200,out;
    if(ctx.scenario==='slow')await new Promise(f=>setTimeout(f,8000));
    const core=/\/auth\/|\/customer\/profile$|\/chef\/application$/.test(u.pathname);
    if(ctx.scenario==='error'&&!core){status=503;out={code:'SERVICE_UNAVAILABLE',message:'Service unavailable',timestamp:ctx.iso()};}
    else if(!r){status=404;out={code:'NOT_FOUND',message:'no mock '+req.method+' '+u.pathname};}
    else{try{out=await r[2]({params:compile(r[1]).exec(u.pathname).slice(1),query:u.searchParams,body,headers:req.headers,raw:Buffer.concat(chunks)});if(out&&out.__status){status=out.__status;out={...out};delete out.__status;}else if(out===undefined||out===null)status=204;}catch(e){status=500;out={code:'MOCK_CRASH',message:String(e.stack)};}}
    log.write(`${new Date().toISOString().slice(11,19)} ${status} ${req.method} ${req.url} ${r?r[3]:'UNMOCKED'}${status===500?' '+out.message:''}\n`);
    status===204?send(204):send(status,out);
  });
});
if(require.main===module)server.listen(port,'0.0.0.0',()=>console.log('mock on',port,'routes',routes.length));
module.exports={server,ctx};
