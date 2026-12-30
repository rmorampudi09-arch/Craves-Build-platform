// Shared ids so every module talks about the same people, kitchens, dishes and orders.
const u=(p,n)=>`${p}0000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
module.exports={
  identity:u(1,1), customerProfile:u(1,2), chefApplication:u(1,3), otherChefIdentity:n=>u(2,n),
  kitchen:n=>u(3,n),   // 1..12. kitchen(1) = the signed-in chef's own kitchen
  dish:n=>u(4,n),      // dishes 1..10 belong to kitchen 1, 11..20 to kitchen 2, ...
  image:n=>u(5,n), order:n=>`${require('crypto').createHash('md5').update('o'+n).digest('hex').slice(0,8)}-0000-4000-8000-${String(n).padStart(12,'0')}`, address:n=>u(7,n), plan:n=>u(8,n), subscription:n=>u(9,n),
  misc:n=>`a0000000-0000-4000-8000-${String(n).padStart(12,'0')}`,
};
