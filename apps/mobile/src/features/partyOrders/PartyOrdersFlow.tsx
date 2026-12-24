import React from 'react';
import {Alert} from 'react-native';
import {useNavigation, type NavigationProp, type ParamListBase} from '@react-navigation/native';
import {useAppSelector} from '../../app/store/hooks';
import {failureText} from './pageParts';
import {PartyOrdersModal, type PartyOrdersModalProps} from './PartyOrders';
import {PARTY_REASONS, partyOrdersApi, type PartyRequest} from './partyOrdersApi';

/** The party pages joined to the app: an accepted price becomes an order for the chosen address, and its page takes the payment. */
export function PartyOrdersFlow({onClose, kitchen}: Pick<PartyOrdersModalProps, 'onClose' | 'kitchen'>) {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const location = useAppSelector(state => state.customerShell.selectedLocation);
  const placing = React.useRef(false);

  const openOrder = (orderId: string) => {
    onClose();
    navigation.navigate('CustomerOrderDetail', {orderId});
  };
  const place = async (request: PartyRequest, addressId: string) => {
    if (placing.current) {
      return;
    }
    placing.current = true;
    try {
      const checkout = await partyOrdersApi.checkout(request.id, addressId);
      openOrder(checkout.orders[0]!.orderId);
    } catch (failure) {
      Alert.alert('Order not placed', failureText(failure, 'Your price is kept. Check your connection and try again.', PARTY_REASONS));
    } finally {
      placing.current = false;
    }
  };
  const pay = (request: PartyRequest) => {
    if (location?.kind !== 'SAVED_ADDRESS') {
      Alert.alert('Where is the party?', 'Your price is kept. Choose a saved address at the top of Home, then come back here to pay.');
      return;
    }
    Alert.alert('Deliver the party here?', `${location.displayName}\n\nFor another place, choose its address at the top of Home first.`, [
      {text: 'Not now', style: 'cancel'},
      {text: 'Continue to pay', onPress: () => {
        place(request, location.addressId).catch(() => undefined);
      }},
    ]);
  };

  return <PartyOrdersModal kitchen={kitchen} onClose={onClose} onOpenOrder={openOrder} onPay={pay} visible />;
}
