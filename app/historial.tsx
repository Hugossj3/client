import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { AppText } from '@/components/ui/AppText';
import { useAuth } from '@/context/AuthContext';
import { useSettings } from '@/context/SettingsContext';
import { api } from '@/lib/api';
import { formatDate, money, parseAmount } from '@/lib/format';

type HistorialItem = {
  id_nomina: number;
  fecha: string;
  tipo: string;
  salario_bruto: number;
  deducciones: number;
  neto: number;
};

type Concepto = {
  nombre: string;
  tipo: string;
  cantidad: number;
  importe: number;
};

type Deduccion = {
  tipo: string;
  descripcion: string;
  importe: number;
};

type Detalle = {
  id_nomina: number;
  fecha: string;
  tipo: string;
  salario_bruto: number;
  deducciones_total: number;
  neto: number;
  numero_pagas: number;
  prorrateadas: boolean | number;
  tipo_contrato: string;
  conceptos: Concepto[];
  deducciones: Deduccion[];
};

function tipoLabel(tipo: string) {
  return tipo === 'rapido' ? 'Cálculo rápido' : 'Cálculo avanzado';
}

function concepto(detalle: Detalle, tipo: string) {
  return detalle.conceptos.find((item) => item.tipo === tipo);
}

function deduccion(detalle: Detalle, tipo: string) {
  return detalle.deducciones.find((item) => item.tipo === tipo);
}

export default function HistorialScreen() {
  const { token, user } = useAuth();
  const { colors } = useSettings();
  const [items, setItems] = useState<HistorialItem[]>([]);
  const [detalle, setDetalle] = useState<Detalle | null>(null);
  const [editing, setEditing] = useState(false);
  const [salario, setSalario] = useState('');
  const [horas, setHoras] = useState('');
  const [pagas, setPagas] = useState('12');
  const [complementos, setComplementos] = useState('0');
  const [otras, setOtras] = useState('0');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [pendingDelete, setPendingDelete] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setError('');
    setLoading(true);
    try {
      const data = await api<HistorialItem[]>('/api/calcular/historial', { token });
      setItems(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el historial');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  if (!user || !token) {
    return (
      <AppScreen title="Historial" subtitle="Inicia sesión para ver tus cálculos guardados.">
        <AppButton label="Iniciar sesión" onPress={() => router.replace('/login')} />
      </AppScreen>
    );
  }

  function fillForm(data: Detalle) {
    const base = concepto(data, 'salario_base');
    const extra = concepto(data, 'complemento');
    const otrasDeducciones = deduccion(data, 'otras');
    setSalario(String(base ? Number(base.importe) : data.salario_bruto));
    setHoras(base?.cantidad != null ? String(Number(base.cantidad)) : '');
    setPagas(String(data.numero_pagas || 12));
    setComplementos(String(extra ? Number(extra.importe) : 0));
    setOtras(String(otrasDeducciones ? Number(otrasDeducciones.importe) : 0));
  }

  async function consultar(id: number) {
    setError('');
    setEditing(false);
    setPendingDelete(null);
    try {
      const data = await api<Detalle>(`/api/calcular/historial/${id}`, { token });
      setDetalle(data);
      fillForm(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo consultar el cálculo');
    }
  }

  async function guardarCambios() {
    if (!detalle) return;
    setError('');
    setSaving(true);
    try {
      await api(`/api/calcular/historial/${detalle.id_nomina}`, {
        method: 'PUT',
        token,
        body: {
          salario_bruto: parseAmount(salario),
          horas: parseAmount(horas),
          numero_pagas: Number(pagas) || 12,
          prorrateadas: Boolean(detalle.prorrateadas),
          complementos: parseAmount(complementos),
          otras_deducciones: parseAmount(otras),
        },
      });
      setEditing(false);
      await load();
      await consultar(detalle.id_nomina);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo modificar el cálculo');
    } finally {
      setSaving(false);
    }
  }

  async function eliminar(id: number) {
    setError('');
    try {
      await api(`/api/calcular/historial/${id}`, { method: 'DELETE', token });
      if (detalle?.id_nomina === id) setDetalle(null);
      setPendingDelete(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el cálculo');
    }
  }

  return (
    <AppScreen
      title="Historial"
      subtitle="Cálculos guardados de tu cuenta: fecha, tipo, bruto, deducciones y neto.">
      {loading ? <AppText variant="muted">Cargando historial…</AppText> : null}
      {!loading && items.length === 0 ? (
        <AppText variant="muted">
          Todavía no hay cálculos guardados. En el cálculo preciso usa «Calcular y guardar».
        </AppText>
      ) : null}
      {items.map((item) => (
        <Pressable
          key={item.id_nomina}
          onPress={() => consultar(item.id_nomina)}
          style={{
            borderWidth: 1.5,
            borderColor: detalle?.id_nomina === item.id_nomina ? colors.primary : colors.border,
            backgroundColor: colors.surface,
            borderRadius: 16,
            padding: 14,
            gap: 4,
          }}>
          <AppText variant="subtitle">{formatDate(item.fecha)}</AppText>
          <AppText variant="muted">{tipoLabel(item.tipo)}</AppText>
          <AppText>Bruto: {money(item.salario_bruto)}</AppText>
          <AppText>Deducciones: {money(item.deducciones)}</AppText>
          <AppText>Neto estimado: {money(item.neto)}</AppText>
        </Pressable>
      ))}

      {detalle ? (
        <View style={{ gap: 10 }}>
          <AppText variant="subtitle">Detalle del cálculo</AppText>
          <AppText variant="muted">
            {formatDate(detalle.fecha)} · {tipoLabel(detalle.tipo)}
            {detalle.tipo_contrato ? ` · ${detalle.tipo_contrato}` : ''}
          </AppText>
          <AppText>Salario bruto: {money(detalle.salario_bruto)}</AppText>
          <AppText>Deducciones: {money(detalle.deducciones_total)}</AppText>
          <AppText>Neto estimado: {money(detalle.neto)}</AppText>
          {detalle.conceptos.map((item) => (
            <AppText key={`${item.tipo}-${item.nombre}`} variant="muted">
              {item.nombre}: {money(Number(item.importe))}
            </AppText>
          ))}
          {detalle.deducciones.map((item) => (
            <AppText key={`${item.tipo}-${item.descripcion}`} variant="muted">
              {item.descripcion}: {money(Number(item.importe))}
            </AppText>
          ))}

          {editing ? (
            <View style={{ gap: 12 }}>
              <AppInput label="Salario bruto (€)" value={salario} onChangeText={setSalario} keyboardType="decimal-pad" />
              <AppInput label="Horas" value={horas} onChangeText={setHoras} keyboardType="decimal-pad" />
              <AppInput label="Número de pagas" value={pagas} onChangeText={setPagas} keyboardType="number-pad" />
              <AppInput
                label="Complementos (€)"
                value={complementos}
                onChangeText={setComplementos}
                keyboardType="decimal-pad"
              />
              <AppInput
                label="Otras deducciones (€)"
                value={otras}
                onChangeText={setOtras}
                keyboardType="decimal-pad"
              />
              <AppButton label="Guardar cambios" onPress={guardarCambios} loading={saving} />
              <AppButton label="Cancelar" variant="ghost" onPress={() => setEditing(false)} />
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              <AppButton label="Modificar" variant="secondary" onPress={() => setEditing(true)} />
              {pendingDelete === detalle.id_nomina ? (
                <View style={{ gap: 12 }}>
                  <AppText>¿Eliminar este cálculo? Esta acción no se puede deshacer.</AppText>
                  <AppButton label="Sí, eliminar" onPress={() => eliminar(detalle.id_nomina)} />
                  <AppButton label="No" variant="ghost" onPress={() => setPendingDelete(null)} />
                </View>
              ) : (
                <AppButton label="Eliminar" variant="ghost" onPress={() => setPendingDelete(detalle.id_nomina)} />
              )}
            </View>
          )}
        </View>
      ) : null}

      {error ? <AppText style={{ color: colors.primary }}>{error}</AppText> : null}
    </AppScreen>
  );
}
