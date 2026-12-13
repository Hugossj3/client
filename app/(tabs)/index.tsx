import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppScreen } from '@/components/ui/AppScreen';
import { AppText } from '@/components/ui/AppText';
import { useAuth } from '@/context/AuthContext';
import { useSettings } from '@/context/SettingsContext';

export default function HomeScreen() {
  const { colors } = useSettings();
  const { user } = useAuth();

  return (
    <AppScreen
      title="SalarioApp"
      subtitle="Estima tu salario de forma clara. Hay un cálculo rápido para todo el mundo y un cálculo avanzado si tienes cuenta.">
      <Pressable
        onPress={() => router.push('/calcular')}
        style={[styles.card, { backgroundColor: colors.primary }]}>
        <AppText variant="subtitle" style={{ color: colors.primaryText }}>
          Cálculo rápido
        </AppText>
        <AppText style={{ color: colors.primaryText }}>
          Sin cuenta. Introduce el sueldo por hora y el número de horas. Ejemplo: 15 €/hora × 160 horas = 2.400 €.
        </AppText>
      </Pressable>

      {user ? (
        <>
          <Pressable
            onPress={() => router.push('/nomina')}
            style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.primary, borderWidth: 2 }]}>
            <AppText variant="subtitle" style={{ color: colors.primary }}>
              Cálculo avanzado
            </AppText>
            <AppText variant="muted">
              Hola, {user.nombre}. Incluye pagas, contrato, complementos, IRPF y cotizaciones.
            </AppText>
          </Pressable>
          <Pressable
            onPress={() => router.push('/historial')}
            style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1.5 }]}>
            <AppText variant="subtitle">Historial</AppText>
            <AppText variant="muted">Consulta, modifica o elimina los cálculos que hayas guardado.</AppText>
          </Pressable>
        </>
      ) : (
        <>
          <Pressable
            onPress={() => router.push('/login')}
            style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.primary, borderWidth: 2 }]}>
            <AppText variant="subtitle" style={{ color: colors.primary }}>
              Iniciar sesión
            </AppText>
            <AppText variant="muted">Accede a tu cuenta para usar el cálculo avanzado y el historial.</AppText>
          </Pressable>
          <Pressable
            onPress={() => router.push('/registro')}
            style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1.5 }]}>
            <AppText variant="subtitle">Registrarse</AppText>
            <AppText variant="muted">Crea una cuenta con nombre, correo y contraseña.</AppText>
          </Pressable>
        </>
      )}

      <View style={styles.tips}>
        <AppText variant="subtitle">Cómo funciona</AppText>
        <AppText variant="muted">
          El cálculo rápido multiplica el precio hora por las horas trabajadas y muestra el salario correspondiente.
        </AppText>
        <AppText variant="muted">
          Con cuenta, el cálculo avanzado usa cotizaciones e IRPF guardados en la base de datos, para poder actualizarlos sin cambiar la app.
        </AppText>
        <AppText variant="muted">
          Los resultados se pueden guardar en el historial y el perfil permite consultar y modificar tus datos.
        </AppText>
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 20,
    padding: 20,
    gap: 8,
    minHeight: 120,
    justifyContent: 'center',
  },
  tips: {
    gap: 6,
    marginTop: 8,
  },
});
