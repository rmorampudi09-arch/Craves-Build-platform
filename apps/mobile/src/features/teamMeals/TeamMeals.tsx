import React from 'react';
import {Alert, Pressable, Share, StyleSheet, Text, TextInput, View} from 'react-native';
import {colors, iconSize, spacing, touchTarget, typography} from '../../design/tokens';
import {Badge} from '../../shared/components/Badge';
import {Button} from '../../shared/components/Button';
import {Icon, type IconName} from '../../shared/components/Icon';
import {IconButton} from '../../shared/components/IconButton';
import {indiaDateText} from '../partyOrders/indiaTime';
import {CopyButton, ErrorText, FullPage, PageBody, PageState, pageStyles, useAction, useLoad} from '../partyOrders/pageParts';
import {
  INVITE_DAYS_MAX,
  TEAM_NAME_LIMIT,
  TEAM_REASONS,
  codeIn,
  inviteOpen,
  monthName,
  paysNow,
  paysText,
  shiftMonth,
  teamMealsApi,
  teamMoney,
  type TeamCompany,
  type TeamInvite,
  type TeamMembership,
} from './teamMealsApi';

export interface TeamMealsModalProps {
  visible: boolean;
  onClose: () => void;
  /** Starts an order the company shares for up to `seatLimit` people. The row shows only when the app can do this. */
  onOrderTeamMeal?: (seatLimit: number) => void;
}

/** Meals a company pays for: what it pays and what is left, joining and leaving, and the manager's codes, members and statement. */
export function TeamMealsModal({visible, ...props}: TeamMealsModalProps) {
  return visible ? <TeamMealsPage {...props} /> : null;
}

const VIEWS = {invites: 'Invite people', members: 'Members', statement: 'Monthly statement'} as const;
type TeamView = {kind: keyof typeof VIEWS; company: TeamCompany};

function TeamMealsPage({onClose, onOrderTeamMeal}: Omit<TeamMealsModalProps, 'visible'>) {
  const {data: member, setData: setMember, failed, reload} = useLoad(teamMealsApi.me);
  const [view, setView] = React.useState<TeamView | null>(null);

  return (
    <FullPage closes={!view} onBack={view ? () => setView(null) : onClose} title={view ? VIEWS[view.kind] : 'Team meals'}>
      {member === undefined ? (
        failed ? <PageState onRetry={reload} text="Your team meals could not be loaded." /> : <PageState />
      ) : !member ? (
        <JoinTeam onJoined={setMember} />
      ) : view?.kind === 'invites' ? (
        <Invites company={view.company} companyName={member.companyName} />
      ) : view?.kind === 'members' ? (
        <Members company={view.company} />
      ) : view?.kind === 'statement' ? (
        <Statement currentMonth={view.company.month} />
      ) : (
        <PageBody>
          <CompanyCard member={member} />
          {member.manager ? <ManageTeam onOpen={setView} onOrderTeamMeal={onOrderTeamMeal} /> : null}
          <LeaveTeam member={member} onLeft={() => setMember(null)} />
        </PageBody>
      )}
    </FullPage>
  );
}

function JoinTeam({onJoined}: {onJoined: (member: TeamMembership) => void}) {
  const [name, setName] = React.useState('');
  const [pasted, setPasted] = React.useState('');
  const {busy, error, setError, run} = useAction(TEAM_REASONS);
  const join = () => {
    const code = codeIn(pasted);
    if (!name.trim()) {
      setError('Enter your name.');
    } else if (!code) {
      setError('Paste the whole code from your company.');
    } else {
      run(async () => onJoined(await teamMealsApi.join(code, name)));
    }
  };
  return (
    <PageBody>
      <Text style={pageStyles.muted}>Your company can pay a part of your meals. Ask it for a code and join here.</Text>
      <View style={pageStyles.group}>
        <Text style={pageStyles.label}>Your name (your company's managers see it)</Text>
        <TextInput accessibilityLabel="Your name" maxLength={TEAM_NAME_LIMIT} onChangeText={setName} style={pageStyles.input} value={name} />
      </View>
      <View style={pageStyles.group}>
        <Text style={pageStyles.label}>Code from your company</Text>
        <TextInput
          accessibilityLabel="Code from your company"
          autoCapitalize="none"
          autoCorrect={false}
          multiline
          onChangeText={setPasted}
          placeholder="Paste the code or the whole message"
          placeholderTextColor={colors.placeholder}
          style={[pageStyles.input, pageStyles.notes]}
          value={pasted}
        />
      </View>
      <ErrorText text={error} />
      <Button label="Join" loading={busy} onPress={join} />
    </PageBody>
  );
}

function CompanyCard({member}: {member: TeamMembership}) {
  return (
    <View style={[pageStyles.card, pageStyles.padded]}>
      <View style={pageStyles.row}>
        <Text accessibilityRole="header" style={[pageStyles.section, pageStyles.flex]}>{member.companyName}</Text>
        {member.manager ? <Badge label="Manager" /> : null}
      </View>
      {member.allowance ? (
        <>
          <Text style={pageStyles.muted}>{paysText(member.companyName, member.allowance)}</Text>
          <View style={pageStyles.row}>
            <Left amount={String(member.mealsLeftToday)} label={member.mealsLeftToday === 1 ? 'Meal left today' : 'Meals left today'} />
            {member.monthLeftPaise !== null ? <Left amount={teamMoney(member.monthLeftPaise)} label="Left this month" /> : null}
          </View>
          {paysNow(member) ? <Badge label="Paying now" tone="success" /> : <Badge label="Not paying right now" />}
        </>
      ) : (
        <Text style={pageStyles.muted}>Craves and {member.companyName} are still setting up what the company pays.</Text>
      )}
    </View>
  );
}

const Left = ({amount, label}: {amount: string; label: string}) => (
  <View accessible style={[pageStyles.box, pageStyles.flex]}>
    <Text style={pageStyles.total}>{amount}</Text>
    <Text style={pageStyles.muted}>{label}</Text>
  </View>
);

function ManageTeam({onOpen, onOrderTeamMeal}: {onOpen: (view: TeamView) => void} & Pick<TeamMealsModalProps, 'onOrderTeamMeal'>) {
  const {data: company, failed, reload} = useLoad(teamMealsApi.company);
  const invites = useLoad(teamMealsApi.invites);
  const openCodes = invites.data?.filter(invite => inviteOpen(invite)).length;
  const rows: {label: string; icon: IconName; detail: string; onPress: () => void}[] = company
    ? [
        {
          label: VIEWS.invites,
          icon: 'plus',
          detail: openCodes === undefined ? '' : `${openCodes} open ${openCodes === 1 ? 'code' : 'codes'}`,
          onPress: () => onOpen({kind: 'invites', company}),
        },
        {label: VIEWS.members, icon: 'account', detail: `${company.members} of ${company.seatLimit} seats`, onPress: () => onOpen({kind: 'members', company})},
        {label: VIEWS.statement, icon: 'document', detail: monthName(company.month), onPress: () => onOpen({kind: 'statement', company})},
        // A team meal feeds at least two people.
        ...(onOrderTeamMeal && company.seatLimit >= 2
          ? [{label: 'Order a team meal', icon: 'meal' as const, detail: `For 2 to ${company.seatLimit}`, onPress: () => onOrderTeamMeal(company.seatLimit)}]
          : []),
      ]
    : [];
  return (
    <View style={pageStyles.group}>
      <Text accessibilityRole="header" style={pageStyles.section}>Manage the team</Text>
      <View style={pageStyles.card}>
        {company ? (
          rows.map((row, index) => (
            <Pressable
              key={row.label}
              accessibilityLabel={row.detail ? `${row.label}, ${row.detail}` : row.label}
              accessibilityRole="button"
              onPress={row.onPress}
              style={({pressed}) => [pageStyles.listRow, index > 0 && pageStyles.divider, pressed && pageStyles.pressed]}>
              <Icon color={colors.espressoBrown} name={row.icon} size={iconSize.md} surface={false} />
              <Text style={[styles.rowLabel, pageStyles.flex]}>{row.label}</Text>
              <Text style={pageStyles.muted}>{row.detail}</Text>
            </Pressable>
          ))
        ) : failed ? (
          <PageState onRetry={reload} text="Your team could not be loaded." />
        ) : (
          <PageState />
        )}
      </View>
    </View>
  );
}

function LeaveTeam({member, onLeft}: {member: TeamMembership; onLeft: () => void}) {
  const {busy, error, run} = useAction(TEAM_REASONS);
  return (
    <View style={[pageStyles.card, pageStyles.padded]}>
      <Text style={pageStyles.strong}>Joining another team?</Text>
      <Text style={pageStyles.muted}>You can be in one company at a time. Leave {member.companyName} first.</Text>
      <ErrorText text={error} />
      <Button
        label={`Leave ${member.companyName}`}
        loading={busy}
        onPress={() =>
          Alert.alert(
            `Leave ${member.companyName}?`,
            `It stops paying for your meals. You need a new code to come back${member.manager ? ', and Craves has to make you a manager again' : ''}.`,
            [
              {text: 'Stay', style: 'cancel'},
              {
                text: 'Leave',
                style: 'destructive',
                onPress: () =>
                  run(async () => {
                    await teamMealsApi.leave();
                    onLeft();
                  }),
              },
            ],
          )
        }
        variant="outline"
      />
    </View>
  );
}

function Invites({company, companyName}: {company: TeamCompany; companyName: string}) {
  const {data, setData, failed, reload} = useLoad(teamMealsApi.invites);
  const [people, setPeople] = React.useState(String(Math.max(1, company.seatLimit - company.members)));
  const [days, setDays] = React.useState('7');
  const [made, setMade] = React.useState<TeamInvite | null>(null);
  const {busy, error, setError, run} = useAction(TEAM_REASONS);

  if (!data) {
    return failed ? <PageState onRetry={reload} text="Your codes could not be loaded." /> : <PageState />;
  }
  const make = () => {
    if (Number(people) < 1 || Number(people) > company.seatLimit) {
      setError(`Choose from 1 to ${company.seatLimit} people.`);
    } else if (Number(days) < 1 || Number(days) > INVITE_DAYS_MAX) {
      setError(`A code works from 1 to ${INVITE_DAYS_MAX} days.`);
    } else {
      run(async () => {
        const invite = await teamMealsApi.createInvite(Number(people), Number(days));
        setMade(invite);
        setData([invite, ...data]);
      });
    }
  };
  const revoke = (invite: TeamInvite) =>
    Alert.alert('Stop this code?', 'Nobody can join with it any more. People who already joined stay.', [
      {text: 'Keep it', style: 'cancel'},
      {
        text: 'Stop it',
        style: 'destructive',
        onPress: () =>
          run(async () => {
            await teamMealsApi.revokeInvite(invite.id);
            setData(data.filter(item => item.id !== invite.id));
            setMade(current => (current?.id === invite.id ? null : current));
          }),
      },
    ]);
  const open = data.filter(invite => inviteOpen(invite));
  return (
    <PageBody>
      {made?.code ? (
        <View style={[pageStyles.box, pageStyles.padded]}>
          <Text style={pageStyles.strong}>Your new code</Text>
          <Text selectable style={pageStyles.text}>{made.code}</Text>
          <Text style={pageStyles.muted}>Copy or share it now. It is shown only this once.</Text>
          <View style={pageStyles.row}>
            <CopyButton key={made.id} style={pageStyles.flex} text={made.code} />
            <Button
              label="Share"
              onPress={() => {
                Share.share({
                  message: `Join ${companyName} on Craves for team meals. In the Craves app open Profile, then Team meals, and paste this code: ${made.code}`,
                }).catch(() => undefined);
              }}
              style={pageStyles.flex}
            />
          </View>
        </View>
      ) : null}
      <View style={pageStyles.row}>
        <NumberField label="People who can use it" onChange={setPeople} value={people} />
        <NumberField label={`Days it works (1 to ${INVITE_DAYS_MAX})`} onChange={setDays} value={days} />
      </View>
      <ErrorText text={error} />
      <Button label="Make a code" loading={busy} onPress={make} variant={made ? 'outline' : 'primary'} />
      <Text accessibilityRole="header" style={pageStyles.section}>Open codes</Text>
      {open.length ? (
        <View style={pageStyles.card}>
          {open.map((invite, index) => (
            <View key={invite.id} style={[pageStyles.listRow, index > 0 && pageStyles.divider]}>
              <View style={pageStyles.flex}>
                <Text style={pageStyles.strong}>{invite.uses} of {invite.maxUses} used</Text>
                <Text style={pageStyles.muted}>Ends {indiaDateText(invite.expiresAt)}</Text>
              </View>
              <Button
                accessibilityLabel={`Stop the code that ends ${indiaDateText(invite.expiresAt)}`}
                disabled={busy}
                label="Stop"
                onPress={() => revoke(invite)}
                style={styles.small}
                variant="ghost"
              />
            </View>
          ))}
        </View>
      ) : (
        <Text style={pageStyles.muted}>No open codes.</Text>
      )}
    </PageBody>
  );
}

const NumberField = ({label, value, onChange}: {label: string; value: string; onChange: (value: string) => void}) => (
  <View style={[pageStyles.flex, pageStyles.group]}>
    <Text style={pageStyles.label}>{label}</Text>
    <TextInput
      accessibilityLabel={label}
      keyboardType="number-pad"
      maxLength={6}
      onChangeText={typed => onChange(typed.replace(/\D/g, ''))}
      style={pageStyles.input}
      value={value}
    />
  </View>
);

const firstMembers = () => teamMealsApi.members();

function Members({company}: {company: TeamCompany}) {
  const {data, setData, failed, reload} = useLoad(firstMembers);
  const {busy, error, run} = useAction(TEAM_REASONS);
  if (!data) {
    return failed ? <PageState onRetry={reload} text="Members could not be loaded." /> : <PageState />;
  }
  return (
    <PageBody>
      <Text style={pageStyles.muted}>{company.seatLimit} seats. Craves changes who is a manager.</Text>
      <ErrorText text={error} />
      <View style={pageStyles.card}>
        {data.items.map((person, index) => (
          <View key={person.personId} style={[pageStyles.listRow, index > 0 && pageStyles.divider]}>
            <Text style={[styles.rowLabel, pageStyles.flex]}>{person.displayName}</Text>
            {person.manager ? (
              <Badge label="Manager" />
            ) : (
              <IconButton
                accessibilityLabel={`Remove ${person.displayName}`}
                disabled={busy}
                icon="close"
                onPress={() =>
                  Alert.alert(`Remove ${person.displayName}?`, 'The company stops paying for their meals.', [
                    {text: 'Keep', style: 'cancel'},
                    {
                      text: 'Remove',
                      style: 'destructive',
                      onPress: () =>
                        run(async () => {
                          await teamMealsApi.removeMember(person.personId);
                          setData({...data, items: data.items.filter(item => item.personId !== person.personId)});
                        }),
                    },
                  ])
                }
              />
            )}
          </View>
        ))}
      </View>
      {data.nextCursor ? (
        <Button
          label="Show more"
          loading={busy}
          onPress={() =>
            run(async () => {
              const next = await teamMealsApi.members(data.nextCursor!);
              setData({items: [...data.items, ...next.items], nextCursor: next.nextCursor});
            })
          }
          variant="outline"
        />
      ) : null}
    </PageBody>
  );
}

const mealsText = (meals: number, teamMeals: number) =>
  [`${meals} ${meals === 1 ? 'meal' : 'meals'}`, teamMeals ? `${teamMeals} team ${teamMeals === 1 ? 'meal' : 'meals'}` : ''].filter(Boolean).join(' · ');

function Statement({currentMonth}: {currentMonth: string}) {
  const [month, setMonth] = React.useState(currentMonth);
  const load = React.useCallback(() => teamMealsApi.statement(month), [month]);
  const {data, failed, reload} = useLoad(load);
  // While another month loads, the last one's money must not stand under its name.
  const statement = data?.month === month ? data : null;
  return (
    <>
      <View style={styles.months}>
        <IconButton accessibilityLabel="Month before" icon="arrow-left" onPress={() => setMonth(shiftMonth(month, -1))} />
        <Text accessibilityLiveRegion="polite" accessibilityRole="header" style={[pageStyles.section, styles.month]}>
          {monthName(month)} {month.slice(0, 4)}
        </Text>
        <IconButton accessibilityLabel="Month after" disabled={month >= currentMonth} icon="chevron-right" leaves onPress={() => setMonth(shiftMonth(month, 1))} />
      </View>
      {!statement ? (
        failed ? <PageState onRetry={reload} text="This statement could not be loaded." /> : <PageState />
      ) : (
        <PageBody>
          <View style={[pageStyles.card, pageStyles.padded]}>
            <Line label="Company pays" total value={teamMoney(statement.companySharePaise)} />
            <Line label="Food total" value={teamMoney(statement.subtotalPaise)} />
            <Line label="Orders" value={mealsText(statement.meals, statement.teamMeals)} />
            {statement.dueDate ? <Line label="To pay by" value={indiaDateText(`${statement.dueDate}T12:00:00Z`)} /> : null}
          </View>
          {statement.people.length ? (
            <View style={pageStyles.card}>
              {statement.people.map((person, index) => (
                <View key={`${person.personId}-${index}`} style={[pageStyles.listRow, index > 0 && pageStyles.divider]}>
                  <View style={pageStyles.flex}>
                    <Text style={styles.rowLabel}>{person.displayName}</Text>
                    <Text style={pageStyles.muted}>{mealsText(person.meals, person.teamMeals)}</Text>
                  </View>
                  <Text style={pageStyles.strong}>{teamMoney(person.companySharePaise)}</Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={pageStyles.muted}>No meals this month.</Text>
          )}
        </PageBody>
      )}
    </>
  );
}

const Line = ({label, value, total = false}: {label: string; value: string; total?: boolean}) => (
  <View style={pageStyles.row}>
    <Text style={[total ? pageStyles.strong : pageStyles.muted, pageStyles.flex]}>{label}</Text>
    <Text style={total ? pageStyles.total : pageStyles.text}>{value}</Text>
  </View>
);

const styles = StyleSheet.create({
  rowLabel: {color: colors.textPrimary, fontSize: typography.body},
  small: {minHeight: touchTarget.minimum, paddingHorizontal: spacing.sm},
  months: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs},
  month: {flex: 1, textAlign: 'center'},
});
