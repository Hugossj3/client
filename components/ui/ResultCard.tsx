import { StyleSheet, View } from 'react-native';

import { useSettings } from '@/context/SettingsContext';
import { money } from '@/lib/format';
import { AppText } from './AppText';

type Props = {
  formula?: string;
  bruto: number;
  neto: number;
  totalDeducciones?: number;
  extra?: { label: string; value: string }[];
  avisos?: string[];
};

export function ResultCard({ formula, bruto, neto, totalDeducciones, extra, avisos }: Props) {
  const { colors } = useSettings();

  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <AppText variant="subtitle">Resultado</AppText>
      {formula ? (
        <AppText variant="subtitle" style={{ color: colors.primary }}>
          {formula}
        </AppText>
      ) : null}
      <View style={styles.row}>
        <AppText variant="muted">Salario bruto</AppText>
        <AppText>{money(bruto)}</AppText>
      </View>
      {totalDeducciones != null ? (
        <View style={styles.row}>
          <AppText variant="muted">Deducciones</AppText>
          <AppText>{money(totalDeducciones)}</AppText>
        </View>
      ) : null}
      {extra?.map((item) => (
        <View key={item.label} style={styles.row}>
          <AppText variant="muted">{item.label}</AppText>
          <AppText>{item.value}</AppText>
        </View>
      ))}
      <View style={[styles.neto, { borderTopColor: colors.border }]}>
        <AppText variant="subtitle">Neto estimado</AppText>
        <AppText variant="subtitle" style={{ color: colors.primary }}>
          {money(neto)}
        </AppText>
      </View>
      {avisos?.map((aviso) => (
        <AppText key={aviso} variant="muted">
          {aviso}
        </AppText>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1.5,
    borderRadius: 18,
    padding: 16,
    gap: 10,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  neto: {
    borderTopWidth: 1,
    paddingTop: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
});
