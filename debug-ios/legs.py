import json, sys
I='iPhone 17 Pro,iPhone 17,iPhone 16 Pro,iPhone'; M='iPad mini'; SM='iPhone SE,iPhone 17e,iPhone 16e,iPhone 13 mini,iPhone 12 mini'
def leg(name,mac,device,parts,text='',look=''): return dict(name=name,mac=mac,device=device,parts=parts,text=text,look=look)
w=lambda role,pages,data='normal',names='':dict(name=f'walk-{role.lower()}-{data}',role=role,data=data,run=f'debug-ios/walk.py {role} {pages} {names}'.strip())
t=lambda g,role=None,qa='',names='',n='':dict(name=f'taps-{g.lower()}{n}',role=role or g,qa=qa,run=f'debug-ios/taps.py {g} {names}'.strip())
S=[t('NONE'),t('DONE','NONE'),t('CUSTOMER')]
C=[t('CHEF'),t('NEWCHEF','CHEF','chefStatus=NOT_SUBMITTED&draft=1&pan=1')]
ALL=[
 leg('taps-customer-iphone','macos-26',I,S), leg('taps-chef-iphone','macos-26',I,C),
 leg('walk-customer-iphone','macos-26',I,[w('CUSTOMER',4)]), leg('walk-chef-iphone','macos-26',I,[w('CHEF',4)]),
 leg('taps-customer-ipad','macos-26',M,[*S,t('SIDE','CUSTOMER')]), leg('taps-chef-ipad','macos-26',M,C),
 leg('walk-customer-small-big-text','macos-26',SM,[w('CUSTOMER',3,'worst')],'extra-extra-extra-large'), leg('walk-chef-small-big-text','macos-26',SM,[w('CHEF',3,'worst')],'extra-extra-extra-large'),
 leg('walk-ipad','macos-26',M,[w('CUSTOMER',2),w('CHEF',2)]),
 leg('dark-empty-error','macos-26',I,[w('CUSTOMER',1,'empty'),w('CHEF',1,'empty'),w('CUSTOMER',1,'error'),w('CHEF',1,'error')],'','dark'),
]
AGAIN=[leg('taps-customer-iphone','macos-26',I,S), leg('taps-chef-iphone','macos-26',I,C), leg('taps-customer-ipad','macos-26',M,[*S,t('SIDE','CUSTOMER')]), leg('taps-chef-ipad','macos-26',M,C), leg('walk-customer-iphone','macos-26',I,[w('CUSTOMER',4)]), leg('walk-customer-small-big-text','macos-26',SM,[w('CUSTOMER',3,'worst')],'extra-extra-extra-large'), leg('walk-customer-ipad','macos-26',M,[w('CUSTOMER',2)]), leg('empty-error','macos-26',I,[w('CUSTOMER',1,'empty'),w('CHEF',1,'empty'),w('CUSTOMER',1,'error')],'','dark')]
THIRD=[leg('taps-customer-iphone','macos-26',I,S), leg('taps-customer-ipad','macos-26',M,[t('CUSTOMER')]), leg('taps-chef-iphone','macos-26',I,[t('CHEF')]), leg('taps-chef-ipad','macos-26',M,[t('CHEF')]), leg('walk-small-big-text','macos-26',SM,[w('CUSTOMER',4,'worst','home,kitchen,chefs,mpd,mprev,mppay,mymp')],'extra-extra-extra-large')]
TRIAL=[leg('trial-iphone','macos-26',I,[t('NONE'),t('CUSTOMER',names='location,cart')]), leg('trial-ipad','macos-26',M,[w('CUSTOMER',2,names='home,filter,kitchen,cart'),w('CHEF',2,names='cdash,cord,cdish')])]
PROBE=[leg('probe-customer','macos-26',I,[t('PROBESIGNIN','NONE'),t('PROBE','CUSTOMER')]), leg('probe-chef','macos-26',I,[t('PROBECHEF','CHEF')])]
json.dump(PROBE if 'probe' in sys.argv else THIRD if 'third' in sys.argv else TRIAL if 'trial' in sys.argv else AGAIN if 'again' in sys.argv else ALL,open('debug-ios/legs.json','w'),indent=1)
