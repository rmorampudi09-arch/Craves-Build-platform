// QA fake API: addresses, email/password, deletion, inbox, support, referrals, lists, data, meal plans, custom plans.
// Toggles, set with GET /__qa?name=value (they survive reset=1, clear one with name=):
//   email=verified|unverified|none|pending   password=set|unset|shared|off   deletion=none|<DeletionStatus>  deletionScope=CUSTOMER|CHEF|ALL
//   cases=both|customer|chef   referral=enrolled|notenrolled|hold   pay=paid|razorpay|failed   chefs=wait|accept|suggest|reject   customPlans=on|off
const fs=require('fs'),path=require('path'),{randomUUID}=require('crypto');
module.exports=ctx=>{
  const {ids,iso,day,err}=ctx;
  const worst=()=>ctx.scenario==='worst',empty=()=>ctx.scenario==='empty';
  const fill=(text,max)=>text.repeat(Math.ceil(max/text.length)).slice(0,max).trim();
  const WORD='Chinnaanjaneyaswamydevasthanamveedhi';
  const PARA='Your order from Sri Venkateswara Home Kitchen is taking longer than usual because of heavy rain near Kukatpally Housing Board Colony, so the rider will reach you a little late. ';
  const instantOn=(date,hhmm)=>new Date(`${date}T${hhmm}:00+05:30`).toISOString();
  const weekday=date=>new Date(`${date}T00:00:00Z`).getUTCDay()||7;
  const by=(list,id)=>list.find(x=>x.id===id);
  const gone=what=>err(404,'NOT_FOUND',`${what} was not found.`);

  // ---------- people, kitchens and dishes used by plans, lists and referrals ----------
  // Names, prices and food types come from browse.js, so a plan and the dish behind it always agree.
  const browse=require('./browse')(ctx);
  const read=(route,id)=>browse.find(r=>r[0]==='GET'&&r[1]===route)[2]({params:[id]});
  const kitchenName=k=>read('/api/v1/catalog/kitchens/:id',ids.kitchen(k)).kitchenName;
  // dish(k,i): dish i (1..10) of kitchen k
  const dish=(k,i)=>{const d=read('/api/v1/catalog/menu-items/:id',ids.dish((k-1)*10+i));return{id:d.id,name:d.itemName,food:d.foodType,price:d.price};};
  const money=n=>Number(n).toFixed(2);

  // ---------- seed data, built once per scenario ----------
  function seed(){
    const s={addresses:[],notices:[],cases:[],lists:[],subs:[],occ:{},payments:{},requests:[],keys:{},reported:new Set(),
      prefs:['IN_APP','PUSH','EMAIL'].map(channel=>({channel,enabled:channel!=='EMAIL',updatedAt:iso(-6000)})),
      consent:{personalization:!empty(),productAnalytics:false},email:null,pending:null,revision:1,password:null,deletion:null,joined:false,calls:0};
    if(empty()){s.prefs=[];return s;}
    s.addresses=addresses();s.notices=notices();s.cases=cases();s.lists=lists();s.requests=planRequests();
    subscriptions(s);
    return s;
  }
  const S=()=>ctx.state[`account:${ctx.scenario}`]??=seed();

  function addresses(){
    const [first,last]=ctx.nameOf?ctx.nameOf():['Asha','Rao'];
    const base={identityId:ids.identity,recipientName:`${first} ${last}`,contactPhoneNumber:'+919876543210',addressLine2:null,landmark:null,areaName:'Kukatpally',districtName:'Medchal-Malkajgiri',city:'Hyderabad',state:'Telangana',postalCode:'500072',isDefault:false,active:true,createdAt:iso(-9e4),updatedAt:iso(-9e3)};
    const list=[
      {...base,id:ids.address(1),addressLabel:'HOME',addressLine1:'Flat 402, Sri Sai Residency, Road No 3',landmark:'Near Forum Mall',latitude:17.4948,longitude:78.3996,isDefault:true},
      {...base,id:ids.address(2),addressLabel:'WORK',addressLine1:'5th Floor, Cyber Heights',areaName:'Madhapur',districtName:'Hyderabad',postalCode:'500081',latitude:17.4483,longitude:78.3915},
      {...base,id:ids.address(3),addressLabel:'OTHER',addressLine1:'12-5-149/A, Old Village Road',areaName:'Moosapet',postalCode:'500018',latitude:null,longitude:null},
      {...base,id:ids.address(4),addressLabel:'Amma’s house',recipientName:'Padma Rao',contactPhoneNumber:'9848022338',addressLine1:'Plot 77, Vivekananda Nagar',addressLine2:'Second lane after the water tank',landmark:'Opposite Rythu Bazaar',areaName:'Nizampet',postalCode:'500090',latitude:17.5169,longitude:78.3846},
    ];
    if(!worst())return list;
    const long={addressLine1:fill(`Flat No. 1204/B, 12th Floor, Block C-2, Sri Venkateswara Lakshmi Narasimha Residency Phase II, ${WORD}, `,250),
      addressLine2:fill('Behind Hanuman Temple, Lane 14, Kukatpally Housing Board Colony Sixth Phase Extension, ',250),landmark:fill('Opposite the old water tank next to Ratnadeep Supermarket and Sri Chaitanya Junior College, ',240),
      areaName:fill('Kukatpally Housing Board Colony Sixth Phase Extension West ',115),districtName:'Medchal-Malkajgiri Rural Mandal District',recipientName:fill(`${first} ${last} `,160)};
    list.forEach((a,i)=>Object.assign(a,long,i===3?{addressLabel:fill('Pinni and Babai’s Weekend Farm House Near Shamirpet Lake ',80)}:{}));
    for(let n=5;n<=12;n++)list.push({...list[1],id:ids.address(n),addressLabel:n%2?WORD:'OTHER',latitude:17.49+n/1000,longitude:78.4+n/1000});
    return list;
  }

  function notices(){
    // [title, body, noticeType, targetType, targetId, minutesAgo, read]
    const rows=[
      ['Your order is out for delivery','Ravi is on the way with your food. Keep your phone near you.','ORDER_OUT_FOR_DELIVERY','DELIVERY',ids.order(5),4,0],
      ['Chef accepted your order','Chettinad Samayal is cooking your order now.','CHEF_ACCEPTED_ORDER','ORDER',ids.order(2),22,0],
      ['Payment received','We received ₹460 for your order.','PAYMENT_SUCCEEDED','ORDER',ids.order(2),25,1],
      ['A chef suggested a change','Udupi Aaharam offers Bisi Bele Bath for Tuesday lunch. Answer before the time ends.','PLAN_REQUEST_UPDATE','PLAN_REQUEST',ids.misc(201),40,0],
      ['20% off this weekend','Use code WEEKEND20 on orders above ₹299.','PROMO_OFFER','OFFER',null,95,0],
      ['A kitchen you saved is open','Udupi Aaharam is taking orders until 9:30 pm.','KITCHEN_OPEN','KITCHEN',ids.kitchen(3),180,1],
      ['Order delivered','Enjoy your meal. Tell the chef how it was.','ORDER_DELIVERED','ORDER',ids.order(6),1500,0],
      ['Chef could not take your order','Your money goes back to your UPI account in 3 to 5 days.','CHEF_REJECTED_ORDER','ORDER',ids.order(8),1600,1],
      ['Refund sent','₹320 was sent to the UPI account you paid with.','REFUND_COMPLETED','ORDER',ids.order(12),1700,1],
      ['Your meal plan renews soon','Everyday Andhra Lunch renews in 3 days.','SUBSCRIPTION_RENEWAL','SUBSCRIPTION',ids.subscription(1),2900,1],
      ['Coupon for you','₹75 off your next order. It ends on Sunday.','COUPON_ISSUED','COUPON',null,4400,1],
      ['Your email is verified','You can now log in with your email.','ACCOUNT_EMAIL_VERIFIED','ACCOUNT',null,5900,1],
      ['Reply from Craves support','We have added the missing item refund to your request.','SUPPORT_REPLY','SUPPORT_CASE',ids.misc(301),7300,0],
      ['Planned maintenance','Craves will be unavailable from 2 am to 3 am on Sunday.','SYSTEM_MAINTENANCE','SYSTEM',null,10000,1],
      ['Welcome to Craves','Home-cooked food from chefs near you.',null,null,null,40000,1],
      // Chef side: the server sends one inbox to both sides, the app sorts them.
      ['New order to accept','2 dishes, ₹440. Accept within 5 minutes.','CHEF_NEW_ORDER','CHEF_ORDER',ids.order(1),2,0],
      ['Order handed over','The rider picked up order CRV-1042.','CHEF_ORDER_PICKED_UP','CHEF_ORDER',ids.order(2),130,1],
      ['New plan request','A customer asks for 3 meals a week.','CHEF_PLAN_REQUEST','PLAN_REQUEST',ids.misc(201),200,0],
      ['Payout sent','₹8,240 is on the way to your bank.','CHEF_PAYOUT_SENT','CHEF_PAYOUT',null,1800,1],
      ['New review','A customer gave you 5 stars.','CHEF_REVIEW_RECEIVED','CHEF_REVIEW',null,2600,0],
      ['Your document was approved','Your FSSAI certificate is verified.','CHEF_DOCUMENT_APPROVED','CHEF_DOCUMENT',null,8000,1],
    ];
    const make=([title,body,noticeType,targetType,targetId,ago,read],i)=>({id:ids.misc(1001+i),title,body,noticeType,targetType,targetId,readAt:read?iso(-ago+1):null,createdAt:iso(-ago)});
    if(!worst())return rows.map(make);
    const long=rows.map(([t,b,...rest],i)=>[fill(`${t} from Sri Lakshmi Venkateswara ${WORD} `,i%3?90:200),fill(`${b} ${PARA}${WORD} `,i%4?320:2000),...rest.slice(0,-1),0]);
    for(let i=0;i<120;i++)long.push([`Order update ${i+1}`,PARA,'ORDER_STATUS','ORDER',ids.order(1),20000+i*60,0]);
    return long.map(make);
  }

  // ---------- support ----------
  const caseNumber=n=>'CRV-'+n.toString(16).toUpperCase().padStart(28,'0');
  function makeCase(n,role,subject,status,orderId,messages,ago=3000){
    const ME=ids.identity,at=i=>iso(-ago+i*45);
    const msgs=messages.map(([who,body],i)=>({id:ids.misc(4000+n*20+i),senderIdentityId:who==='SUPPORT'?null:ME,senderRole:who,body,internalNote:false,createdAt:at(i)}));
    const last=who=>msgs.filter(m=>(m.senderRole==='SUPPORT')===(who==='SUPPORT')).pop()?.createdAt??null;
    const steps=status==='OPEN'?['OPEN']:['RESOLVED','CLOSED'].includes(status)?['OPEN','IN_PROGRESS',...(status==='CLOSED'?['RESOLVED']:[]),status]:['OPEN',status];
    const end=at(msgs.length);
    return{supportCase:{id:ids.misc(300+n),caseNumber:caseNumber(0xA17C00+n),requesterIdentityId:ME,requesterRole:role,orderId,subject,status,assignedToIdentityId:null,lastRequesterMessageAt:last(role),lastSupportMessageAt:last('SUPPORT'),
        resolvedAt:['RESOLVED','CLOSED'].includes(status)?end:null,closedAt:status==='CLOSED'?end:null,createdAt:at(0),updatedAt:end},
      messages:msgs,statusHistory:steps.map((newStatus,i)=>({id:ids.misc(6000+n*10+i),oldStatus:steps[i-1]??null,newStatus,actorIdentityId:i?null:ME,actorRole:i?'SUPPORT':role,note:null,createdAt:at(i)}))};
  }
  function cases(){
    const w=worst(),sub=t=>w?fill(`${t} ${WORD} and the replacement also did not arrive on time `,160):t,msg=t=>w?fill(`${t} ${PARA}`,1500):t;
    const talk=(role,...turns)=>turns.map((t,i)=>[i%2?'SUPPORT':role,msg(t)]);
    const list=[
      makeCase(1,'CUSTOMER',sub('One item was missing'),'WAITING_FOR_REQUESTER',ids.order(6),talk('CUSTOMER','The pulihora was not in the bag.','Sorry about that. Can you send a photo of the bag?')),
      makeCase(2,'CUSTOMER',sub('How do I change my number?'),'OPEN',null,talk('CUSTOMER','I have a new phone number.'),200),
      makeCase(3,'CUSTOMER',sub('Food arrived cold'),'RESOLVED',ids.order(7),talk('CUSTOMER','The food was cold when it came.','We refunded ₹90 to your UPI account.','Thank you.'),9000),
      makeCase(4,'CUSTOMER',sub('Refund not received'),'CLOSED',ids.order(12),talk('CUSTOMER','It has been a week.','Your bank confirmed the refund today.'),30000),
      makeCase(5,'CHEF',sub('Rider did not come'),'IN_PROGRESS',ids.order(2),talk('CHEF','Food is ready for 25 minutes and no rider came.','We are sending another rider.','Still waiting.'),90),
      makeCase(6,'CHEF',sub('Change my bank account'),'OPEN',null,talk('CHEF','I want to use a new bank account for payouts.'),400),
      makeCase(7,'CHEF',sub('Menu photo not showing'),'RESOLVED',null,talk('CHEF','My biryani photo is blank.','Fixed. Please check again.'),12000),
    ];
    if(w)for(let n=8;n<=32;n++)list.push(makeCase(n,n%2?'CUSTOMER':'CHEF',sub(`Problem ${n}`),'OPEN',null,talk(n%2?'CUSTOMER':'CHEF','Please help.'),15000+n*100));
    return list;
  }
  const visibleCases=()=>{const side=(ctx.cases||'both').toUpperCase();return S().cases.filter(c=>side==='BOTH'||c.supportCase.requesterRole===side).map(c=>c.supportCase).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));};
  const addCase=(role,subject,orderId,message)=>{const s=S(),n=100+ ++s.calls,c=makeCase(n,role,subject,'OPEN',orderId,[[role,message]],0);s.cases.push(c);return c;};
  function chat({body},guest){
    const text=[...body.messages].reverse().find(m=>m.role==='user').content,turn=body.messages.filter(m=>m.role==='user').length;
    if(worst())return{reply:fill(`${PARA}\n\n1. Open Orders and choose the order.\n2. Tap Help.\n3. ${WORD}${WORD}\n\n`,1900),supportCase:turn>2?{id:ids.misc(301),caseNumber:caseNumber(0xA17C01)}:null};
    if(/call|human|agent|ticket|person/i.test(text)){const c=addCase(guest?'CUSTOMER':body.contextRole,'Help from chat',body.orderId??null,text).supportCase;return{reply:'I have told our team. They will call you soon.',supportCase:{id:c.id,caseNumber:c.caseNumber}};}
    const replies=['Hi. I can help with orders, payments and your account. What happened?','Thanks. Open Orders, choose the order and tap Help to see your choices.','Refunds go back to the UPI or card you paid with in 3 to 5 days.','If this did not help, write "call me" and our team will phone you.'];
    return{reply:replies[(turn-1)%replies.length],supportCase:null};
  }

  // ---------- food lists ----------
  const listItem=(k,i,availability='AVAILABLE')=>{const d=dish(k,i);return{menuItemId:d.id,itemName:d.name,availability,pricePaise:Math.round(d.price*100)};};
  function lists(){
    const mk=(n,name,items)=>({id:ids.misc(500+n),name,version:1,items});
    if(!worst())return[mk(1,'Sunday lunch',[listItem(2,1),listItem(2,2,'UNAVAILABLE'),listItem(3,8),{...listItem(4,3,'UNKNOWN'),pricePaise:null}]),mk(2,'Kids like these',[listItem(3,6)]),mk(3,'Try later',[])];
    return Array.from({length:50},(_,n)=>mk(n+1,fill(n%2?`${WORD}${WORD}`:`Dishes for Amma and Nanna’s anniversary weekend ${n+1} `,60),n?[listItem(2,1)]:Array.from({length:40},(_,i)=>listItem(1+Math.floor(i/10),1+i%10,i%3?'AVAILABLE':'UNAVAILABLE'))));
  }
  const listOut=l=>({id:l.id,name:l.name,itemCount:l.items.length,version:l.version,items:l.items});
  const withList=(id,change)=>{const l=by(S().lists,id);return l?change(l)??listOut(l):gone('This list');};

  // ---------- meal plans ----------
  const PLANS=[null,
    {name:'Everyday Andhra Lunch',period:'WEEKLY',amount:699,photo:true,slots:{LUNCH:'12:30'},days:[1,2,3,4,5],text:'Rice, dal, a curry and a fry. Cooked the same morning.'},
    {name:'Fortnight of Breakfasts',period:'FORTNIGHTLY',amount:1299,photo:false,slots:{BREAKFAST:'08:00'},days:[1,2,3,4,5,6],text:'A different breakfast each day.'},
    {name:'Full Month Lunch and Dinner',period:'MONTHLY',amount:7499,photo:true,slots:{LUNCH:'13:00',DINNER:'20:00'},days:[1,2,3,4,5,6,7],text:'Two meals a day for 28 days.'},
    {name:'Light Dinners',period:'WEEKLY',amount:549.5,photo:false,slots:{DINNER:'19:30'},days:[1,3,5],text:null},
    {name:'Four Lunches a Month',period:'MONTHLY',amount:899,photo:true,slots:{LUNCH:'13:30'},dates:[5,12,19,26],text:'One lunch a week, on fixed dates.'},
  ];
  const planNo=id=>[1,2,3,4,5].find(n=>ids.plan(n)===id);
  const planOut=n=>{const p=PLANS[n];return{id:ids.plan(n),planCode:`PLAN-${n}`,name:worst()?fill(`${p.name} with Unlimited Rice, Seasonal Curries and ${WORD} `,160):p.name,description:p.text&&(worst()?fill(`${p.text} ${PARA}`,2000):p.text),
    billingPeriod:p.period,amount:money(worst()?999999.99:p.amount),currency:'INR',imageUrl:p.photo?`/api/v1/subscriptions/plans/${ids.plan(n)}/image?v=1`:null};};
  const scheduleOut=n=>{
    const p=PLANS[n],old=n===4,items=[]; // plan 4 is an old schedule: dishes without saved name or price
    for(const d of p.days||p.dates)for(const[slot,time]of Object.entries(p.slots)){
      const x=dish(n,1+(items.length*3+n)%10);
      items.push({menuItemId:x.id,menuItemName:old?null:x.name,menuItemCategory:old?null:'Main course',menuItemFoodType:old?null:x.food,menuItemPrice:old?null:money(x.price),menuItemCurrency:old?null:'INR',quantity:worst()?10:1,
        isoDayOfWeek:p.days?d:null,dayOfMonth:p.days?null:d,mealSlotCode:slot,serviceTime:`${time}:00`,sequenceNumber:items.length+1});
    }
    return{planId:ids.plan(n),recurrenceType:p.days?'WEEKLY':'MONTHLY',timezone:'Asia/Kolkata',items};
  };
  const policyOut=n=>{const on=n!==4;return{customerPauseEnabled:on,customerResumeEnabled:on,customerCancelEnabled:on,customerSkipEnabled:on,pauseCutoffMinutes:on?720:null,resumeLeadMinutes:on?720:null,cancelCutoffMinutes:on?0:null,skipCutoffMinutes:on?720:null,holidayPolicyReference:null,unusedMealPolicyReference:null,refundPolicyReference:null};};
  const PAUSE_DAYS={WEEKLY:1,FORTNIGHTLY:3,MONTHLY:7},CYCLE={WEEKLY:7,FORTNIGHTLY:14,MONTHLY:28};

  function makeSub(id,n,status,start,address,extra={}){
    const p=planOut(n),allowed=PAUSE_DAYS[p.billingPeriod],live=['ACTIVE','PAUSED'].includes(status);
    return{id,planId:p.id,status,startDate:day(start),endDate:null,nextServiceDate:null,deliveryAddressId:address,notes:worst()?fill(PARA,2000):null,createdAt:iso(start*1440-600),updatedAt:iso(-60),
      planName:p.name,billingPeriod:p.billingPeriod,amount:p.amount,currency:'INR',nextBillingDate:status==='ACTIVE'?day(4):null,planImageUrl:p.imageUrl,pauseDaysPerBill:allowed,pauseDaysLeft:live?allowed:null,pauseAutoResumeDate:null,dayCredits:[],...extra};
  }
  // Meals from day `from` to day `to`; past days became orders, future days wait for one.
  function makeOccurrences(n,from,to,future){
    const sched=scheduleOut(n).items,out=[];
    for(let d=from;d<=to;d++){
      const date=day(d),groups={};
      for(const i of sched)if(i.isoDayOfWeek?i.isoDayOfWeek===weekday(date):i.dayOfMonth===Number(date.slice(8)))(groups[i.mealSlotCode]??=[]).push(i);
      for(const[slot,items]of Object.entries(groups))out.push({id:randomUUID(),serviceDate:date,mealSlotCode:slot,serviceAt:instantOn(date,items[0].serviceTime.slice(0,5)),status:d<=0?'ORDER_CREATED':future,
        items:items.map(i=>({menuItemId:i.menuItemId,quantity:i.quantity,sequenceNumber:i.sequenceNumber})),orderId:d<=0?ids.order([16,6,7][out.length%3]):null});
    }
    return out;
  }
  const credit=(n,over)=>({id:ids.misc(700+n),kind:'DECLINE',firstDate:day(-1),lastDate:day(-1),mealSlotCode:'LUNCH',days:null,status:'PENDING_CHOICE',refundAmount:null,currency:'INR',choiceDeadline:iso(2880),extendAvailable:true,...over});
  function subscriptions(s){
    const add=(sub,occ)=>{s.subs.push(sub);s.occ[sub.id]=occ;sub.nextServiceDate=occ.find(o=>o.serviceDate>day(0)&&o.status==='READY_FOR_ORDER')?.serviceDate??null;};
    const a=makeOccurrences(1,-5,13,'READY_FOR_ORDER'),next=a.filter(o=>o.serviceDate>day(0));
    next[1].status='SKIPPED';next[3].status='CANCELLED';
    add(makeSub(ids.subscription(1),1,'ACTIVE',-10,ids.address(1),{dayCredits:[credit(1,{firstDate:next[3].serviceDate,lastDate:next[3].serviceDate,refundAmount:worst()?'124999.95':'139.80'}),credit(2,{firstDate:day(-6),lastDate:day(-6),status:'EXTENDED'})]}),a);
    add(makeSub(ids.subscription(2),3,'PAUSED',-9,ids.address(2),{pauseDaysLeft:4,pauseAutoResumeDate:day(4),dayCredits:[credit(3,{kind:'PAUSE',mealSlotCode:null,firstDate:day(-3),lastDate:day(-1),days:3})]}),makeOccurrences(3,-6,-3,'READY_FOR_ORDER'));
    add(makeSub(ids.subscription(3),2,'PENDING_PAYMENT',2,ids.address(1)),makeOccurrences(2,2,12,'BILLING_PENDING'));
    add(makeSub(ids.subscription(4),5,'EXPIRED',-60,ids.address(1),{endDate:day(-32)}),makeOccurrences(5,-60,-32,'READY_FOR_ORDER'));
    add(makeSub(ids.subscription(5),4,'CANCELLED',-30,ids.address(4),{endDate:day(-20),dayCredits:[credit(4,{firstDate:day(-22),lastDate:day(-22),mealSlotCode:'DINNER',status:'REFUND_REQUESTED'})]}),makeOccurrences(4,-30,-20,'READY_FOR_ORDER'));
    add(makeSub(ids.subscription(6),1,'PAYMENT_FAILED',1,ids.address(2)),makeOccurrences(1,1,8,'PAYMENT_PENDING'));
    for(const sub of s.subs)s.payments[sub.id]=payment(sub,{PENDING_PAYMENT:'PAYMENT_REQUESTED',PAYMENT_FAILED:'FAILED'}[sub.status]??'PAID');
  }
  const PROVIDER={providerOrderId:'order_QAfake0000001',checkoutKeyId:'rzp_test_QAfakekey'};
  function payment(sub,status){
    const n=[1,2,3,4,5,6].find(i=>ids.subscription(i)===sub.id),days=CYCLE[sub.billingPeriod],start=sub.startDate;
    const p={id:n?ids.misc(800+n):randomUUID(),invoiceId:n?ids.misc(810+n):randomUUID(),subscriptionId:sub.id,cycleStart:start,cycleEnd:new Date(Date.parse(start)+days*864e5).toISOString().slice(0,10),amount:sub.amount,currency:'INR',status:'PAYMENT_REQUESTED',provider:'RAZORPAY',
      providerOrderId:null,providerPaymentId:null,checkoutKeyId:null,paymentSessionId:null,providerStatus:null,createdAt:sub.createdAt,updatedAt:iso(-5),paidAt:null};
    return status==='PAYMENT_REQUESTED'?p:settle(p,status);
  }
  const settle=(p,status)=>Object.assign(p,PROVIDER,{status,updatedAt:iso(),...(status==='PAID'?{providerPaymentId:'pay_QAfake0000001',providerStatus:'captured',paidAt:iso()}:{})});
  function markPaid(p){
    const s=S(),sub=by(s.subs,p.subscriptionId);
    settle(p,'PAID');Object.assign(sub,{status:'ACTIVE',updatedAt:iso(),nextBillingDate:p.cycleEnd,pauseDaysLeft:sub.pauseDaysPerBill});
    s.occ[sub.id].forEach(o=>{if(/PENDING/.test(o.status))o.status='READY_FOR_ORDER';});
    sub.nextServiceDate=s.occ[sub.id].find(o=>o.status==='READY_FOR_ORDER')?.serviceDate??null;
    return p;
  }
  const withSub=(id,change)=>{const s=S(),sub=by(s.subs,id);if(!sub)return gone('This plan');const r=change(sub,s.occ[id],s);if(r)return r;sub.updatedAt=iso();return sub;};
  const wrongState=()=>err(409,'SUBSCRIPTION_STATE_CONFLICT','This plan cannot be changed right now.');
  const invoice=(id,change)=>{const p=Object.values(S().payments).find(x=>x.invoiceId===id);return p?change(p):gone('This invoice');};

  // ---------- custom plan requests ----------
  const HOURS=60;
  function meal(id,d,slot,k,i,status='WAITING_CHEF',over={}){
    const x=dish(k,i);
    return{id,isoDayOfWeek:d,mealSlotCode:slot,chefIdentityId:k===1?ids.identity:ids.otherChefIdentity(k),kitchenId:ids.kitchen(k),kitchenName:kitchenName(k),menuItemId:x.id,itemName:x.name,quantity:worst()?10:1,unitPrice:money(x.price),status,answerBy:status==='ACCEPTED'?null:iso(14*HOURS),replacementUsed:false,suggestion:null,...over};
  }
  const suggest=(id,kind,over={},status='WAITING_CUSTOMER')=>({id,kind,menuItemId:null,itemName:null,unitPrice:null,isoDayOfWeek:null,mealSlotCode:null,swapWithMealId:null,note:null,status,...over});
  const asDish=(k,i)=>{const x=dish(k,i);return{menuItemId:x.id,itemName:x.name,unitPrice:money(x.price)};};
  const note=()=>worst()?fill(PARA,500):'I do not cook this on that day. Will this do?';
  const requestOut=r=>{const weekly=r.meals.reduce((t,m)=>t+Number(m.unitPrice)*m.quantity,0);return{...r,weeklyPrice:money(weekly),totalPrice:money(weekly*r.weeks)};};
  const makeRequest=(id,status,billingPeriod,meals,over={})=>({id,status,closeReason:null,billingPeriod,weeks:{WEEKLY:1,FORTNIGHTLY:2,MONTHLY:4}[billingPeriod],deliveryAddressId:ids.address(1),payBy:null,currency:'INR',createdAt:iso(-600),meals,...over});
  function planRequests(){
    const m=n=>ids.misc(2100+n),g=n=>ids.misc(2200+n),ok='ACCEPTED';
    const closed=(base,last)=>[meal(m(base),1,'LUNCH',2,1,ok),meal(m(base+1),3,'DINNER',3,2,last,{answerBy:null})];
    return[
      makeRequest(ids.misc(201),'WAITING','FORTNIGHTLY',[
        meal(m(1),1,'BREAKFAST',3,8,ok),meal(m(2),1,'LUNCH',2,3),
        meal(m(3),2,'LUNCH',3,4,'SUGGESTED',{suggestion:suggest(g(1),'DISH',{...asDish(3,2),note:note()})}),
        meal(m(4),2,'DINNER',4,9,'SUGGESTED',{suggestion:suggest(g(2),'SLOT',{isoDayOfWeek:4,mealSlotCode:'LUNCH'})}),
        meal(m(5),3,'LUNCH',5,1,'SUGGESTED',{suggestion:suggest(g(3),'DISH_AND_SLOT',{...asDish(5,7),isoDayOfWeek:5,mealSlotCode:'DINNER',note:note()})}),
        meal(m(6),4,'DINNER',6,6,'SUGGESTED',{suggestion:suggest(g(4),'SWAP',{swapWithMealId:m(1)})}),
        meal(m(7),5,'LUNCH',2,10,'SWAP_ASKED',{suggestion:suggest(g(5),'SWAP',{swapWithMealId:m(8)},'WAITING_OTHER_CHEF')}),
        meal(m(8),6,'LUNCH',4,2,ok),
        meal(m(9),6,'DINNER',7,1,'REJECTED',{answerBy:iso(40)}),
        meal(m(10),6,'BREAKFAST',8,5,'REJECTED',{replacementUsed:true}),
      ]),
      makeRequest(ids.misc(202),'READY_TO_PAY','WEEKLY',[meal(m(21),1,'LUNCH',2,1,ok),meal(m(22),3,'LUNCH',3,2,ok),meal(m(23),5,'DINNER',2,6,ok)],{payBy:iso(20*HOURS)}),
      makeRequest(ids.misc(203),'STARTED','MONTHLY',[meal(m(31),2,'LUNCH',5,1,ok),meal(m(32),4,'LUNCH',5,3,ok)],{createdAt:iso(-9000)}),
      makeRequest(ids.misc(204),'REJECTED','WEEKLY',closed(41,'REJECTED'),{closeReason:'CHEF_REJECTED',createdAt:iso(-12000)}),
      makeRequest(ids.misc(205),'CANCELLED','WEEKLY',closed(51,'WAITING_CHEF'),{closeReason:'CUSTOMER_CANCELLED',createdAt:iso(-15000)}),
      makeRequest(ids.misc(206),'EXPIRED','WEEKLY',closed(61,'SUGGESTED').map((x,i)=>i?{...x,suggestion:suggest(g(6),'DISH',asDish(3,1))}:x),{closeReason:'CUSTOMER_TIMEOUT',createdAt:iso(-18000)}),
      makeRequest(ids.misc(207),'EXPIRED','WEEKLY',closed(71,ok),{closeReason:'PAYMENT_TIMEOUT',createdAt:iso(-21000)}),
    ];
  }
  // How chefs react to a new request: the `chefs` toggle.
  function chefAnswers(m){
    const k=[1,2,3,4,5,6,7,8].find(n=>ids.kitchen(n)===m.kitchenId)||2;
    if(ctx.chefs==='accept')Object.assign(m,{status:'ACCEPTED',answerBy:null});
    if(ctx.chefs==='reject')m.status='REJECTED';
    if(ctx.chefs==='suggest')Object.assign(m,{status:'SUGGESTED',suggestion:suggest(randomUUID(),'DISH',{...asDish(k,m.menuItemId===dish(k,2).id?1:2),note:note()})});
    return m;
  }
  const settleRequest=r=>{if(r.status==='WAITING'&&r.meals.every(m=>m.status==='ACCEPTED'))Object.assign(r,{status:'READY_TO_PAY',payBy:iso(24*HOURS)});return requestOut(r);};
  const findDish=id=>{for(let k=1;k<=8;k++)for(let i=1;i<=10;i++)if(ids.dish((k-1)*10+i)===id)return[k,i];return[2,1];};
  const withMeal=([rid,mid],allowed,change)=>{
    const r=by(S().requests,rid),m=r&&by(r.meals,mid);if(!m)return gone('This request');
    if(r.status!=='WAITING'||!allowed.includes(m.status))return err(409,'PLAN_REQUEST_CHANGED','This request has changed. Check it again.');
    change(m,r);return settleRequest(r);
  };

  // ---------- account ----------
  const emailState=()=>{
    const s=S(),mode=ctx.email||(empty()?'none':'verified'),long='venkata.satyanarayana.lakshmi.narasimha.chakravarthy+craves@mail.kukatpallyhousingboardcolony.example.com';
    const email=s.email??(mode==='none'?null:worst()?long:'qa@example.com');
    const pending=s.pending??(mode==='pending'?challenge(email):null);
    return{email,emailVerified:s.email!==null?!s.pending:mode==='verified'&&!s.pending,emailRevision:s.revision,pending,serverTime:iso()};
  };
  const challenge=email=>({challengeId:randomUUID(),maskedEmail:email.replace(/^(.)[^@]*/,'$1•••'),expiresAt:iso(10),resendAvailableAt:iso(0.5),deliveryStatus:'ACCEPTED'});
  const passwordState=()=>{const mode=S().password??(ctx.password||(empty()?'unset':'set')),e=emailState();return{passwordSet:mode==='set',email:e.email,emailVerified:e.emailVerified,sharedPassword:mode==='shared'};};
  const deletionView=(scope,status)=>({requestId:ids.misc(901),scope,status,requestedAt:iso(-2000),dueAt:['SCHEDULED','WAITING_ON_OPEN_ITEMS','ERASING'].includes(status)?iso(14*1440):null,reviewNote:status==='REJECTED'?(worst()?fill(PARA,900):'You have an open order. Ask again after it is delivered.'):null});
  const deletionNow=()=>S().deletion??(ctx.deletion&&ctx.deletion!=='none'?deletionView(ctx.deletionScope||'CUSTOMER',ctx.deletion):null);
  const openDeletion=()=>{const d=deletionNow();return d&&!['CANCELLED','REJECTED','COMPLETED'].includes(d.status)?d:null;};
  // For base.js: identity().pendingDeletion, so the strip above every screen can be tested.
  ctx.pendingDeletion=()=>{const d=openDeletion();return d&&{requestId:d.requestId,scope:d.scope,status:d.status,dueAt:d.dueAt};};

  // ---------- referrals ----------
  const notJoined=()=>ctx.referral==='notenrolled'&&!S().joined;
  const refused=()=>err(403,'REFERRAL_ACCOUNT_NOT_ENROLLED_OR_INACTIVE','Join the programme first.');
  const refCode=()=>({code:'CRAVES2345678ABC',link:worst()?`https://craves.example/r/CRAVES2345678ABC?${fill('campaign=winter-',400)}`:'https://craves.example/r/CRAVES2345678ABC',qrPath:'/api/v1/referrals/me/code/qr'});
  const big=(normal,large)=>empty()?'0':String(worst()?large:normal);
  const overview=()=>({asOf:iso(),currency:'INR',pendingPaise:big(12500,123456789000),availablePaise:big(48250,987654321099),reservedPaise:big(0,55555555500),balanceUpdatedAt:iso(-30),onReviewHold:ctx.referral==='hold',
    levels:[1,2,3].map(level=>({level,netEarnedPaise:big(30000/level,90000000000/level)})),downline:[1,2,3].map(level=>({level,members:big(12*level,1234567*level)})),code:refCode(),
    cashout:{enabled:true,eligible:!empty()&&ctx.referral!=='hold',reason:ctx.referral==='hold'?'ON_REVIEW_HOLD':empty()?'BELOW_MINIMUM':'ELIGIBLE',minimumPaise:'10000'},spendingEnabled:true,
    policy:{revision:'3',ratesBps:[200,100,50],capBps:350,holdDays:7,minimumPaise:'10000',customerBonusPaise:'5000',inviteeDiscountPaise:'5000',unusedShare:'retain'}});
  const rewards=()=>empty()?[]:Array.from({length:worst()?60:9},(_,i)=>{
    const status=['CREDITED','PENDING','CREDITED','REVERSED','CANCELLED'][i%5],track=i%3?'UPLINE':'CUSTOMER',amount=worst()?9876543210+i:2500+i*375,back=['REVERSED','CANCELLED'].includes(status)?amount:0;
    return{id:ids.misc(1500+i),track,level:track==='CUSTOMER'?0:1+i%3,amountPaise:String(amount),reversedPaise:String(back),netPaise:String(amount-back),status,createdAt:iso(-i*1500-60),holdUntil:iso(-i*1500+10080)};
  });
  const chefEarnings=()=>{
    const credited=Number(big(86000,987654321000)),reversed=Number(big(6000,123456000)),cap=worst()?500000000000:500000,used=empty()?0:worst()?cap:80000,month=day(0).slice(0,7);
    return{currency:'INR',asOf:iso(),creditedPaise:String(credited),reversedPaise:String(reversed),netRecordedPaise:String(credited-reversed),postingMonth:month,monthlyCapPaise:String(cap),monthUsedPaise:String(used),monthRemainingPaise:String(cap-used),monthlyCapReached:used>=cap,
      settlementDestination:'CHEF_EARNINGS',withdrawalAvailability:'CHECK_VERIFIED_CHEF_EARNINGS_BALANCE',recentPostings:Array.from({length:empty()?0:worst()?50:6},(_,i)=>({id:ids.misc(1700+i),amountPaise:String((i%4===3?-1:1)*(worst()?1234567890:4200+i*310)),postingMonth:month,postedAt:iso(-i*700-20)}))};
  };

  const page=(rows,query,fallback)=>{const limit=Number(query.get('limit'))||fallback,from=Number((query.get('cursor')||'c0').slice(1))||0,more=from+limit<rows.length;return{rows:rows.slice(from,from+limit),nextCursor:more?`c${from+limit}`:null,hasMore:more};};
  const PLACES=[['KPHB Colony','Kukatpally, Hyderabad, Telangana',17.4938,78.3995],['Kukatpally Metro Station','NH 65, Kukatpally, Hyderabad',17.4849,78.4138],['Forum Sujana Mall','KPHB Phase 6, Hyderabad',17.4844,78.3889],['Nizampet Village','Bachupally, Hyderabad',17.5169,78.3846],['Hitech City','Madhapur, Hyderabad',17.4435,78.3772],['Moosapet','Hyderabad, Telangana',17.4722,78.4266],['Miyapur Bus Stop',null,17.4968,78.3614]];
  const A='/api/v1/customer/addresses',N='/api/v1/notifications',V='/api/v1/advanced',P='/api/v1/subscriptions',R=`${P}/plan-requests`,AUTH='/api/v1/auth';
  const saveAddress=(target,body)=>{const s=S();if(body.isDefault)s.addresses.forEach(a=>{a.isDefault=false;});Object.assign(target,body,{updatedAt:iso()});if(!s.addresses.some(a=>a.isDefault)&&s.addresses[0])s.addresses[0].isDefault=true;return target;};
  const metres=(a,lat,lng)=>Math.hypot((a.latitude-lat)*111320,(a.longitude-lng)*106170);

  return [
    // addresses
    ['GET',A,()=>S().addresses],
    ['POST',A,({body})=>{const a={id:randomUUID(),identityId:ids.identity,active:true,createdAt:iso()};S().addresses.push(a);return saveAddress(a,body);}],
    ['GET',`${A}/recommendation`,({query})=>{
      const lat=Number(query.get('latitude')),lng=Number(query.get('longitude')),r=Number(query.get('matchRadiusMeters'))||100;
      const near=S().addresses.filter(a=>a.latitude!==null).map(a=>[metres(a,lat,lng),a]).sort((x,y)=>x[0]-y[0])[0],hit=near&&near[0]<=r;
      return{locationType:hit?'SAVED_ADDRESS':'LIVE_GPS',latitude:hit?near[1].latitude:lat,longitude:hit?near[1].longitude:lng,selectedSavedAddress:hit?near[1]:null,distanceMeters:hit?near[0]:null,matchRadiusMeters:r};
    }],
    ['POST',`${A}/reverse-geocode`,()=>({formattedAddress:worst()?fill(`${WORD}, Kukatpally Housing Board Colony, Hyderabad, Telangana 500072, `,400):'Road No. 3, KPHB Phase 6, Kukatpally, Hyderabad, Telangana 500072',houseNumber:null,street:'Road No. 3',area:worst()?fill('Kukatpally Housing Board Colony Extension ',150):'Kukatpally',city:'Hyderabad',district:'Medchal-Malkajgiri',state:'Telangana',postalCode:'500072',country:'India',confidence:'High',preciseHouseNumber:false})],
    ['POST',`${A}/location-search`,({body})=>({results:PLACES.filter(p=>worst()||p.join(' ').toLowerCase().includes(String(body.query||'').trim().toLowerCase())).map(([title,subtitle,latitude,longitude],i)=>({id:`qa-place-${i}`,title:worst()?fill(`${title} ${WORD} Road Junction `,140):title,subtitle:worst()?fill(`${subtitle} `,240):subtitle,latitude,longitude}))})],
    ['PUT',`${A}/:id`,({params:[id],body})=>{const a=by(S().addresses,id);return a?saveAddress(a,body):gone('This address');}],
    ['DELETE',`${A}/:id`,({params:[id]})=>{const s=S(),a=by(s.addresses,id);if(!a)return gone('This address');s.addresses=s.addresses.filter(x=>x!==a);if(a.isDefault&&s.addresses[0])s.addresses[0].isDefault=true;return null;}],

    // email, password, deletion
    ['GET',`${AUTH}/email-verification`,emailState],
    ['POST',`${AUTH}/email-verification/challenges`,({body})=>{if(/^taken@/i.test(body.email))return err(409,'EMAIL_IN_USE','That email is used by another account.');Object.assign(S(),{email:body.email,pending:challenge(body.email)});return emailState();}],
    ['POST',`${AUTH}/email-verification/resend`,()=>{const s=S(),e=emailState();if(!e.pending)return err(409,'EMAIL_REQUEST_CONFLICT','Ask for a new code.');s.email=e.email;s.pending=challenge(e.email);return emailState();}],
    ['POST',`${AUTH}/email-verification/verify`,({body})=>{const s=S(),e=emailState();if(!e.pending)return err(409,'EMAIL_REQUEST_CONFLICT','Ask for a new code.');if(body.code==='000000')return err(400,'EMAIL_CODE_INVALID','That code is not right.');Object.assign(s,{email:e.email,pending:null,revision:s.revision+1});if(ctx.email==='pending')ctx.email='verified';return emailState();}],
    ['GET',`${AUTH}/password`,()=>ctx.password==='off'?gone('This step'):passwordState()],
    ['POST',`${AUTH}/password`,()=>{if(passwordState().passwordSet)return err(409,'PASSWORD_ALREADY_SET','A password is already set.');S().password='set';return passwordState();}],
    ['GET',`${AUTH}/me/deletion`,()=>deletionNow()??err(404,'NO_DELETION_REQUEST','There is no delete request.')],
    ['POST',`${AUTH}/me/deletion`,({body})=>{if(openDeletion())return err(409,'ACCOUNT_DELETION_ALREADY_REQUESTED','You already asked for this.');return S().deletion={...deletionView(body.scope,body.scope==='CUSTOMER'?'SCHEDULED':'PENDING_REVIEW'),requestedAt:iso()};}],
    ['DELETE',`${AUTH}/me/deletion`,()=>{const d=openDeletion();if(!d)return err(404,'NO_DELETION_REQUEST','There is no delete request.');if(d.status==='ERASING')return err(409,'ACCOUNT_DELETION_IN_PROGRESS','The account is being deleted now.');return S().deletion={...d,status:'CANCELLED',dueAt:null};}],

    // inbox and channel switches, shared by customer and chef
    ['GET',`${N}/in-app`,({query})=>page([...S().notices].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),query,50).rows],
    ['GET',`${N}/in-app/page`,({query})=>{const{rows,...rest}=page(S().notices.filter(n=>query.get('unreadOnly')!=='true'||!n.readAt).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),query,50);return{notices:rows,...rest};}],
    ['GET',`${N}/in-app/unread-count`,()=>{const n=S().notices.filter(x=>!x.readAt).length;return{unreadCount:worst()&&n?n+1200:n};}],
    ['PATCH',`${N}/in-app/read-all`,()=>{S().notices.forEach(n=>{n.readAt??=iso();});return null;}],
    ['PATCH',`${N}/in-app/:id/read`,({params:[id]})=>{const n=by(S().notices,id);if(n)n.readAt??=iso();return null;}],
    ['GET',`${N}/preferences`,()=>S().prefs],
    ['PUT',`${N}/preferences/:channel`,({params:[channel],body})=>{const s=S(),p={channel,enabled:body.enabled===true,updatedAt:iso()};s.prefs=[...s.prefs.filter(x=>x.channel!==channel),p];return p;}],

    // support, shared by customer and chef
    ['GET','/api/v1/support/cases',({query})=>{const{rows,...rest}=page(visibleCases().filter(c=>!query.get('status')||c.status===query.get('status')),query,20);return{cases:rows,...rest};}],
    ['POST','/api/v1/support/cases',({body})=>addCase(body.contextRole,body.subject,body.orderId??null,body.message)],
    ['GET','/api/v1/support/cases/:id',({params:[id]})=>S().cases.find(c=>c.supportCase.id===id)??gone('This request')],
    ['POST','/api/v1/support/cases/:id/messages',({params:[id],body})=>{const c=S().cases.find(x=>x.supportCase.id===id);if(!c)return gone('This request');if(c.supportCase.status==='CLOSED')return err(409,'SUPPORT_CASE_CLOSED','This request is closed.');
      const at=iso();c.messages.push({id:randomUUID(),senderIdentityId:ids.identity,senderRole:c.supportCase.requesterRole,body:body.message,internalNote:false,createdAt:at});Object.assign(c.supportCase,{lastRequesterMessageAt:at,updatedAt:at});return c;}],
    ['POST','/api/v1/support/chat',r=>chat(r,false)],
    ['POST','/api/v1/support/chat/guest',r=>chat(r,true)],

    // referrals
    ['GET','/api/v1/referrals/me',()=>notJoined()?refused():overview()],
    ['GET','/api/v1/referrals/me/code',()=>notJoined()?err(409,'SOURCE_DEPENDENCY_MISSING','No member yet.'):refCode()],
    ['GET','/api/v1/referrals/me/rewards',({query})=>{if(notJoined())return refused();const{rows,nextCursor}=page(rewards(),query,25);return{items:rows,nextCursor};}],
    ['GET','/api/v1/referrals/me/chef-earnings',()=>notJoined()?refused():chefEarnings()],
    ['POST',`${AUTH}/referrals/enroll`,()=>{const was=!notJoined();S().joined=true;return{accepted:true,status:was?'ALREADY_ENROLLED':'QUEUED'};}],

    // food lists, saved feed, taste data, reports
    ['GET',`${V}/food-lists`,()=>S().lists.map(({items,...l})=>({...l,itemCount:items.length}))],
    ['POST',`${V}/food-lists`,({body})=>{const s=S();if(s.lists.length>=50)return err(409,'FOOD_LIST_LIMIT','You can keep up to 50 lists.');if(s.lists.some(l=>l.name.toLowerCase()===body.name.toLowerCase()))return err(409,'FOOD_LIST_NAME_TAKEN','You already have a list with this name.');const l={id:randomUUID(),name:body.name,version:1,items:[]};s.lists.push(l);return listOut(l);}],
    ['GET',`${V}/food-lists/:id`,({params:[id]})=>withList(id,()=>{})],
    ['PATCH',`${V}/food-lists/:id`,({params:[id],body,headers})=>withList(id,l=>{if(headers['if-match']!==`"${l.version}"`)return err(409,'FOOD_LIST_VERSION_CONFLICT','This list changed on another phone. Open it again.');l.name=body.name;l.version++;})],
    ['DELETE',`${V}/food-lists/:id`,({params:[id]})=>{const s=S();s.lists=s.lists.filter(l=>l.id!==id);return null;}],
    ['PUT',`${V}/food-lists/:id/items/:item`,({params:[id,item]})=>withList(id,l=>{if(!l.items.some(i=>i.menuItemId===item)){l.items.push(listItem(...findDish(item)));l.items[l.items.length-1].menuItemId=item;l.version++;}})],
    ['DELETE',`${V}/food-lists/:id/items/:item`,({params:[id,item]})=>withList(id,l=>{l.items=l.items.filter(i=>i.menuItemId!==item);l.version++;})],
    ['GET',`${V}/saved-feed`,()=>empty()?{dishes:[],regulars:[]}:{
      dishes:Array.from({length:40},(_,i)=>{const k=1+Math.floor(i/10),off=i%3===1;return{menuItemId:ids.dish(i+1),available:!off,familiarity:{timesOrdered:worst()?1287:i%5},recovery:off?{kitchenName:kitchenName(k),nextAvailabilityAt:iso(i%2?180:2000),alternatives:[3,6,9].map(n=>{const d=dish(k,n);return{menuItemId:d.id,name:d.name,pricePaise:Math.round(d.price*100)};})}:null};}),
      regulars:(worst()?[1,2,3,4,5,6,7,8]:[4,5]).map(k=>({kitchenId:ids.kitchen(k),name:kitchenName(k),deliveredOrders:worst()?4321:k+2,lastOrderedAt:iso(-k*3000),exists:true}))}],
    ['GET',`${V}/my-taste-data/consent`,()=>S().consent],
    ['PUT',`${V}/my-taste-data/consent`,({body})=>S().consent={personalization:body.personalization===true,productAnalytics:body.productAnalytics===true}],
    ['GET',`${V}/my-taste-data/export`,()=>({generatedAt:iso(),consent:S().consent,foodLists:S().lists,groupOrders:[]})],
    ['DELETE',`${V}/my-taste-data`,({headers})=>{if(headers['x-confirm-erase']!=='ERASE')return err(400,'ERASE_NOT_CONFIRMED','Confirm first.');Object.assign(S(),{lists:[],consent:{personalization:false,productAnalytics:false}});return null;}],
    ['POST',`${V}/personalized/rank`,({body})=>{const on=S().consent.personalization;return{personalized:on,items:(body.items||[]).map((x,i)=>({...x,reasons:on?[['ORDERED_DISH'],['SAVED_DISH'],['SAVED_KITCHEN'],['ORDERED_KITCHEN']][i%4]:[]}))};}],
    ['GET',`${V}/my-data/export`,()=>({generatedAt:iso(),profile:{name:(ctx.nameOf?ctx.nameOf():['Asha','Rao']).join(' ')},addresses:S().addresses,orders:[],saved:[],missing:worst()?['orders','saved']:[]})],
    ['POST',`${V}/trust/reports`,({body})=>{const s=S();if(s.reported.has(body.targetId))return err(409,'REPORT_ALREADY_SENT','You already reported this. Our team is looking at it.');s.reported.add(body.targetId);return{id:randomUUID(),status:'OPEN'};}],

    // custom plan requests
    ['GET',`${R}/config`,()=>({enabled:ctx.customPlans!=='off',chefAnswerHours:24,customerAnswerHours:24,payHours:24})],
    ['GET',`${R}/eligible-chefs`,({query})=>empty()?[]:[2,3,4,5,6,7,8].map(k=>({chefIdentityId:ids.otherChefIdentity(k),kitchenId:ids.kitchen(k),kitchenName:kitchenName(k),distanceMeters:k===2?850:k*1234,full:k===4,blockedMenuItemIds:k===3&&query.get('mealSlotCode')==='LUNCH'?[dish(3,1).id]:[]}))],
    ['GET',`${R}/mine`,()=>S().requests.map(requestOut)],
    ['POST',R,({body,headers})=>{const s=S(),key='r'+headers['idempotency-key'];
      if(!s.keys[key]){s.keys[key]=makeRequest(randomUUID(),'WAITING',body.billingPeriod,body.meals.map(m=>{const[k,i]=findDish(m.menuItemId);return chefAnswers(meal(randomUUID(),m.isoDayOfWeek,m.mealSlotCode,k,i,'WAITING_CHEF',{chefIdentityId:m.chefIdentityId,quantity:m.quantity}));}),{deliveryAddressId:body.deliveryAddressId,createdAt:iso()});s.requests.unshift(s.keys[key]);}
      return settleRequest(s.keys[key]);}],
    ['GET',`${R}/:id`,({params:[id]})=>{const r=by(S().requests,id);return r?requestOut(r):gone('This request');}],
    ['POST',`${R}/:id/cancel`,({params:[id]})=>{const r=by(S().requests,id);if(!r)return gone('This request');if(!['WAITING','READY_TO_PAY'].includes(r.status))return err(409,'PLAN_REQUEST_CHANGED','This request has already ended.');Object.assign(r,{status:'CANCELLED',closeReason:'CUSTOMER_CANCELLED',payBy:null});return requestOut(r);}],
    ['POST',`${R}/:id/meals/:meal/suggestion/answer`,({params,body})=>withMeal(params,['SUGGESTED'],m=>{
      const g=m.suggestion;
      if(body.answer!=='ACCEPT')return Object.assign(m,{status:'WAITING_CHEF',suggestion:null,answerBy:iso(24*HOURS)});
      if(g.kind==='SWAP')return Object.assign(m,{status:'SWAP_ASKED',suggestion:{...g,status:'WAITING_OTHER_CHEF'}});
      if(g.menuItemId)Object.assign(m,{menuItemId:g.menuItemId,itemName:g.itemName,unitPrice:g.unitPrice});
      return Object.assign(m,{isoDayOfWeek:g.isoDayOfWeek??m.isoDayOfWeek,mealSlotCode:g.mealSlotCode??m.mealSlotCode,status:'ACCEPTED',suggestion:null,answerBy:null});
    })],
    ['POST',`${R}/:id/meals/:meal/replace`,({params,body})=>withMeal(params,['REJECTED'],m=>{const[k,i]=findDish(body.menuItemId);Object.assign(m,meal(m.id,m.isoDayOfWeek,m.mealSlotCode,k,i,'WAITING_CHEF',{chefIdentityId:body.chefIdentityId,quantity:body.quantity,replacementUsed:true}));})],

    // meal plans on sale
    ['GET',`${P}/plans`,()=>empty()?[]:[1,2,3,4,5].map(planOut)],
    ['GET',`${P}/plans/:id/image`,({params:[id]})=>fs.readFileSync(path.join(__dirname,'img',['daily-home-feasts.jpg','home-kitchen-picks.jpg','craves-demo-kitchen-1.jpg'][(planNo(id)||1)%3]))],
    ['GET',`${P}/plans/:id/schedule`,({params:[id]})=>planNo(id)?scheduleOut(planNo(id)):gone('This plan')],
    ['GET',`${P}/plans/:id/policy`,({params:[id]})=>planNo(id)?policyOut(planNo(id)):gone('This plan')],
    ['GET',`${P}/plans/:id`,({params:[id]})=>planNo(id)?planOut(planNo(id)):gone('This plan')],

    // my subscriptions
    ['GET',P,()=>S().subs],
    ['POST',P,({body,headers})=>{
      if(openDeletion()&&openDeletion().scope!=='CHEF')return err(409,'ACCOUNT_DELETION_PENDING','Your account is going to be deleted.');
      const s=S(),n=planNo(body.planId),key='s'+headers['idempotency-key'];if(!n)return gone('This plan');
      if(!s.keys[key]){const from=Math.round((Date.parse(body.startDate)-Date.parse(day(0)))/864e5),sub=makeSub(randomUUID(),n,'PENDING_PAYMENT',from,body.deliveryAddressId,{notes:body.notes??null,createdAt:iso()});
        s.keys[key]=sub;s.subs.unshift(sub);s.occ[sub.id]=makeOccurrences(n,from,from+CYCLE[sub.billingPeriod]-1,'BILLING_PENDING');s.payments[sub.id]=payment(sub,'PAYMENT_REQUESTED');}
      return s.keys[key];}],
    ['GET',`${P}/:id/occurrences`,({params:[id],query})=>S().occ[id]?.slice(-(Number(query.get('limit'))||100))??gone('This plan')],
    ['PATCH',`${P}/:id/pause`,({params:[id]})=>withSub(id,sub=>{if(sub.status!=='ACTIVE')return wrongState();if(!sub.pauseDaysLeft)return err(409,'PAUSE_DAYS_USED','No pause days left this bill.');Object.assign(sub,{status:'PAUSED',nextServiceDate:null,pauseAutoResumeDate:day(sub.pauseDaysLeft+1)});})],
    ['PATCH',`${P}/:id/resume`,({params:[id],body})=>withSub(id,(sub,occ)=>{if(sub.status!=='PAUSED')return wrongState();
      sub.dayCredits.push({...credit(0,{kind:'PAUSE',mealSlotCode:null,firstDate:day(0),lastDate:day(0),days:1}),id:randomUUID()});
      Object.assign(sub,{status:'ACTIVE',pauseAutoResumeDate:null,pauseDaysLeft:Math.max(0,sub.pauseDaysLeft-1),nextBillingDate:sub.nextBillingDate??day(12)});
      if(!occ.some(o=>o.serviceDate>=body.resumeDate))occ.push(...makeOccurrences(planNo(sub.planId),1,10,'READY_FOR_ORDER').filter(o=>o.serviceDate>=body.resumeDate));
      sub.nextServiceDate=body.resumeDate;})],
    ['PATCH',`${P}/:id/cancel`,({params:[id]})=>withSub(id,(sub,occ)=>{if(!['ACTIVE','PAUSED'].includes(sub.status))return wrongState();Object.assign(sub,{status:'CANCELLED',endDate:day(0),nextServiceDate:null,nextBillingDate:null,pauseAutoResumeDate:null});occ.forEach(o=>{if(o.status==='READY_FOR_ORDER')o.status='CANCELLED';});})],
    ['POST',`${P}/:id/skips`,({params:[id],body})=>{const s=S(),sub=by(s.subs,id);if(!sub)return gone('This plan');const meals=s.occ[id].filter(o=>o.serviceDate===body.serviceDate&&o.status==='READY_FOR_ORDER');if(!meals.length)return err(409,'SKIP_NOT_ALLOWED','This meal can no longer be skipped.');meals.forEach(o=>{o.status='SKIPPED';});
      return{id:randomUUID(),subscriptionId:id,serviceDate:body.serviceDate,status:'APPLIED',reason:body.reason??null,occurrenceId:meals[0].id,createdAt:iso(),appliedAt:iso(),updatedAt:iso()};}],
    ['POST',`${P}/:id/day-credits/:credit/choice`,({params:[id,cid],body})=>{const c=by(by(S().subs,id)?.dayCredits??[],cid);if(!c)return gone('This choice');if(c.status!=='PENDING_CHOICE')return err(409,'DAY_CREDIT_SETTLED','You already chose.');c.status=body.choice==='EXTEND'?'EXTENDED':'REFUND_REQUESTED';return c;}],
    ['GET',`${P}/:id`,({params:[id]})=>by(S().subs,id)??gone('This plan')],

    // paying for a plan
    ['GET','/api/v1/subscription-payments/subscriptions/:id',({params:[id]})=>S().payments[id]??gone('This payment')],
    ['GET','/api/v1/subscription-payments/invoices/:id',({params:[id]})=>invoice(id,p=>p)],
    ['POST','/api/v1/subscription-payments/invoices/:id/orders',({params:[id]})=>invoice(id,p=>p.status==='PAID'?p:ctx.pay==='failed'?err(409,'SUBSCRIPTION_INVOICE_NOT_PAYABLE','This bill cannot be paid now.'):ctx.pay==='razorpay'?settle(p,'PAYMENT_PENDING'):markPaid(p))],
    ['POST','/api/v1/subscription-payments/invoices/:id/verify',({params:[id]})=>invoice(id,markPaid)],
  ];
};
