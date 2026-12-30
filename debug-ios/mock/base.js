module.exports=ctx=>{
  const {ids,iso}=ctx;
  const jwt=()=>{const b=o=>Buffer.from(JSON.stringify(o)).toString('base64url');return `${b({alg:'none'})}.${b({sub:ids.identity,exp:Math.floor(Date.now()/1000)+86400,roles:['CUSTOMER','CHEF']})}.qa`;};
  const identity=()=>({id:ids.identity,firebaseUid:'qa-uid',phoneNumber:'+919876543210',email:'qa@example.com',emailVerified:true,
    displayName:ctx.scenario==='worst'?'Venkata Satyanarayana Lakshmi Narasimha Chakravarthy':'Asha Rao',status:'ACTIVE',roles:['CUSTOMER','CHEF'],lastLoginAt:iso(-60),pendingDeletion:ctx.pendingDeletion?.()??null});
  const tokens=()=>({tokenType:'Bearer',accessToken:jwt(),expiresIn:86400,refreshToken:'qa-refresh-'+Date.now(),refreshTokenExpiresAt:iso(60*24*30),identity:identity()});
  const name=()=>ctx.scenario==='worst'?['Venkata Satyanarayana Lakshmi','Narasimha Chakravarthy Subrahmanyam']:['Asha','Rao'];
  ctx.identityOf=identity; ctx.nameOf=name;
  return [
    ['POST','/api/v1/auth/otp/send',()=>({challengeId:'q'.repeat(43),expiresAt:Date.now()+600000,resendAvailableAt:Date.now()+30000})],
    ['POST','/api/v1/auth/otp/verify',({body})=>body.otp==='000000'?ctx.err(400,'OTP_INVALID','That code is not right.'):({firebaseCustomToken:'x'.repeat(200)})],
    ['POST','/api/v1/auth/email-accounts',()=>({accounts:[]})],
    ['POST','/api/v1/auth/firebase/exchange',tokens],
    ['POST','/api/v1/auth/refresh',tokens],
    ['POST','/api/v1/auth/logout',()=>null],
    ['GET','/api/v1/auth/me',()=>({identity:identity()})],
    ['GET','/api/v1/customer/profile',()=>{if(ctx.newCustomer==='1')return ctx.err(404,'CUSTOMER_PROFILE_NOT_FOUND','none');const[f,l]=name();return{id:ids.customerProfile,identityId:ids.identity,registeredPhoneNumber:'+919876543210',firstName:f,lastName:l,email:'qa@example.com',createdAt:iso(-9e4),updatedAt:iso(-9e3)};}],
    ['PUT','/api/v1/customer/profile',({body})=>({id:ids.customerProfile,identityId:ids.identity,registeredPhoneNumber:'+919876543210',email:'qa@example.com',createdAt:iso(-9e4),updatedAt:iso(0),...body})],
  ];
};
