import React from 'react';
import {useRoute, type RouteProp} from '@react-navigation/native';
import type {ChefProductStackParamList, CustomerProfileStackParamList} from '../../../app/navigation/types';
import {SupportChatScreen} from './SupportChatScreen';

export function CustomerSupportChatRouteScreen() {
  const route = useRoute<RouteProp<CustomerProfileStackParamList, 'CustomerSupportChat'>>();
  return <SupportChatScreen contextRole="CUSTOMER" orderId={route.params?.orderId} />;
}

/** "Need help signing in?" on the sign-in screen: no account, so no order and no account answers. */
export function GuestSupportChatRouteScreen() {
  return <SupportChatScreen contextRole="CUSTOMER" guest />;
}

export function ChefSupportChatRouteScreen() {
  const route = useRoute<RouteProp<ChefProductStackParamList, 'ChefSupportChat'>>();
  return <SupportChatScreen contextRole="CHEF" orderId={route.params?.orderId} />;
}
