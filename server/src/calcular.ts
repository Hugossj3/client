import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { authRequired } from './auth-middleware.js';
import { query } from './db.js';

const router = Router();

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

function toNumber(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function asBool(value: unknown) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

const FALLBACK_SS = [
  { concepto: 'Contingencias comunes', porcentaje_trabajador: 4.7, porcentaje_empresa: 23.6 },
  { concepto: 'MEI', porcentaje_trabajador: 0.13, porcentaje_empresa: 0.67 },
  { concepto: 'Desempleo', porcentaje_trabajador: 1.55, porcentaje_empresa: 5.5 },
  { concepto: 'FOGASA', porcentaje_trabajador: 0, porcentaje_empresa: 0.2 },
  { concepto: 'Formación profesional', porcentaje_trabajador: 0.1, porcentaje_empresa: 0.6 },
  { concepto: 'Accidentes de trabajo', porcentaje_trabajador: 0, porcentaje_empresa: 1.5 },
];

const FALLBACK_TRAMOS = [
  { base_minima: 0, base_maxima: 12450, tipo_porcentaje: 19 },
  { base_minima: 12450, base_maxima: 20200, tipo_porcentaje: 24 },
  { base_minima: 20200, base_maxima: 35200, tipo_porcentaje: 30 },
  { base_minima: 35200, base_maxima: 60000, tipo_porcentaje: 37 },
  { base_minima: 60000, base_maxima: 300000, tipo_porcentaje: 45 },
  { base_minima: 300000, base_maxima: null, tipo_porcentaje: 47 },
];

function irpfAnual(base: number, tramos: typeof FALLBACK_TRAMOS) {
  let restante = Math.max(0, base);
  let cuota = 0;
  for (const tramo of tramos) {
    const tope = tramo.base_maxima ?? Number.POSITIVE_INFINITY;
    const ancho = Math.max(0, tope - tramo.base_minima);
    const gravado = Math.min(restante, ancho);
    cuota += gravado * (tramo.tipo_porcentaje / 100);
    restante -= gravado;
    if (restante <= 0) break;
  }
  return cuota;
}

async function loadFiscalParams() {
  const avisos: string[] = [];
  const years = await query<RowDataPacket[]>(
    `SELECT COALESCE(
        (SELECT MAX(ejercicio) FROM parametros_cotizacion),
        (SELECT MAX(ejercicio) FROM configuracion_irpf),
        YEAR(CURDATE())
      ) AS ejercicio`,
  );
  const ejercicio = toNumber(years[0]?.ejercicio) || new Date().getFullYear();

  let parametros = await query<RowDataPacket[]>(
    `SELECT pc.concepto, pc.porcentaje_trabajador, pc.porcentaje_empresa, pc.ejercicio
     FROM parametros_cotizacion pc
     WHERE pc.ejercicio = :ejercicio
       AND (pc.fecha_fin IS NULL OR pc.fecha_fin >= CURDATE())`,
    { ejercicio },
  );
  if (!parametros.length) {
    parametros = FALLBACK_SS as unknown as RowDataPacket[];
    avisos.push('No había parámetros de cotización en la base; se han usado valores generales actualizables.');
  }

  let tramos = await query<RowDataPacket[]>(
    `SELECT t.base_minima, t.base_maxima, t.tipo_porcentaje
     FROM tramos_irpf t
     JOIN configuracion_irpf c ON c.id_configuracion = t.id_configuracion
     WHERE c.ejercicio = :ejercicio
     ORDER BY t.base_minima ASC`,
    { ejercicio },
  );
  if (!tramos.length) {
    tramos = FALLBACK_TRAMOS as unknown as RowDataPacket[];
    avisos.push('No había tramos IRPF en la base; se han usado tramos generales actualizables.');
  }

  return { ejercicio, parametros, tramos, avisos };
}

async function conceptoIds() {
  const rows = await query<RowDataPacket[]>(
    'SELECT id_concepto, tipo FROM conceptos_retributivos',
  );
  return Object.fromEntries(rows.map((row) => [String(row.tipo), Number(row.id_concepto)])) as Record<
    string,
    number
  >;
}

async function ensureContrato(idUsuario: number, idTipoContrato?: number) {
  const existentes = await query<RowDataPacket[]>(
    `SELECT c.*, tc.nombre AS tipo_contrato, tj.nombre AS tipo_jornada, gc.nombre AS grupo_cotizacion
     FROM contratos c
     JOIN tipos_contrato tc ON tc.id_tipo_contrato = c.id_tipo_contrato
     JOIN tipos_jornada tj ON tj.id_tipo_jornada = c.id_tipo_jornada
     JOIN grupos_cotizacion gc ON gc.id_grupo_cotizacion = c.id_grupo_cotizacion
     WHERE c.id_usuario = :id
     ORDER BY c.fecha_inicio DESC`,
    { id: idUsuario },
  );
  if (existentes.length) {
    const contrato = existentes[0];
    if (idTipoContrato && Number(contrato.id_tipo_contrato) !== idTipoContrato) {
      await query(
        'UPDATE contratos SET id_tipo_contrato = :idTipo WHERE id_contrato = :idContrato',
        { idTipo: idTipoContrato, idContrato: contrato.id_contrato },
      );
      const tipos = await query<RowDataPacket[]>(
        'SELECT nombre FROM tipos_contrato WHERE id_tipo_contrato = :id LIMIT 1',
        { id: idTipoContrato },
      );
      contrato.id_tipo_contrato = idTipoContrato;
      contrato.tipo_contrato = tipos[0]?.nombre ?? contrato.tipo_contrato;
    }
    return contrato;
  }

  const [tipos, jornadas, grupos] = await Promise.all([
    query<RowDataPacket[]>('SELECT id_tipo_contrato, nombre FROM tipos_contrato ORDER BY id_tipo_contrato'),
    query<RowDataPacket[]>('SELECT id_tipo_jornada, nombre FROM tipos_jornada ORDER BY id_tipo_jornada'),
    query<RowDataPacket[]>('SELECT id_grupo_cotizacion, nombre FROM grupos_cotizacion ORDER BY id_grupo_cotizacion'),
  ]);
  const tipo = tipos.find((item) => Number(item.id_tipo_contrato) === idTipoContrato) ?? tipos[0];
  const jornada = jornadas[0];
  const grupo = grupos[0];
  if (!tipo || !jornada || !grupo) {
    throw Object.assign(new Error('Faltan catálogos de contrato en la base de datos'), { status: 400 });
  }

  const hoy = new Date().toISOString().slice(0, 10);
  const created = await query<ResultSetHeader>(
    `INSERT INTO contratos
      (id_usuario, id_tipo_contrato, id_tipo_jornada, id_grupo_cotizacion, fecha_inicio, porcentaje_jornada)
     VALUES
      (:idUsuario, :tipo, :jornada, :grupo, :hoy, 100)`,
    {
      idUsuario,
      tipo: tipo.id_tipo_contrato,
      jornada: jornada.id_tipo_jornada,
      grupo: grupo.id_grupo_cotizacion,
      hoy,
    },
  );

  return {
    id_contrato: created.insertId,
    id_tipo_contrato: tipo.id_tipo_contrato,
    porcentaje_jornada: 100,
    tipo_contrato: tipo.nombre,
    tipo_jornada: jornada.nombre,
    grupo_cotizacion: grupo.nombre,
    categoria_profesional: null,
  };
}

type AvanzadoBody = {
  salario_bruto?: unknown;
  sueldo_hora?: unknown;
  horas?: unknown;
  numero_pagas?: unknown;
  prorrateadas?: unknown;
  complementos?: unknown;
  pagas_extra?: unknown;
  otras_deducciones?: unknown;
  retencion_irpf?: unknown;
  id_tipo_contrato?: unknown;
};

async function calcularAvanzado(idUsuario: number, body: AvanzadoBody) {
  const sueldoHora = toNumber(body.sueldo_hora);
  const horas = toNumber(body.horas);
  const salarioBruto = toNumber(body.salario_bruto);
  const numeroPagas = Math.max(12, Math.round(toNumber(body.numero_pagas) || 12));
  const prorrateadas = body.prorrateadas == null ? numeroPagas > 12 : asBool(body.prorrateadas);
  const complementos = Math.max(0, toNumber(body.complementos));
  const pagasExtraImporte = Math.max(0, toNumber(body.pagas_extra));
  const otrasDeducciones = Math.max(0, toNumber(body.otras_deducciones));
  const retencionManual =
    body.retencion_irpf === '' || body.retencion_irpf == null || body.retencion_irpf === undefined
      ? null
      : toNumber(body.retencion_irpf);
  const idTipoContrato = toNumber(body.id_tipo_contrato) || undefined;

  let base = salarioBruto;
  if (base <= 0 && sueldoHora > 0 && horas > 0) {
    base = round2(sueldoHora * horas);
  }
  if (base <= 0) {
    const error = Object.assign(
      new Error('Indica un salario bruto o un sueldo por hora y un número de horas mayores que 0'),
      { status: 400 },
    );
    throw error;
  }

  const avisos: string[] = [];
  const fiscales = await loadFiscalParams();
  avisos.push(...fiscales.avisos);

  const perfiles = await query<RowDataPacket[]>(
    'SELECT * FROM perfiles_fiscales WHERE id_usuario = :id LIMIT 1',
    { id: idUsuario },
  );
  const perfil = perfiles[0];
  if (!perfil) {
    avisos.push('No hay perfil fiscal. Se aplica IRPF general, sin mínimos por descendientes o discapacidad.');
  }

  const contrato = await ensureContrato(idUsuario, idTipoContrato);
  const porcentajeJornada = toNumber(contrato?.porcentaje_jornada) || 100;
  const salarioBase = round2(base * (porcentajeJornada / 100));

  const extrasProrrateadas =
    prorrateadas && numeroPagas > 12 ? round2((salarioBase * (numeroPagas - 12)) / 12) : 0;
  const extraDelPeriodo = extrasProrrateadas > 0 ? extrasProrrateadas : pagasExtraImporte;
  const bruto = round2(salarioBase + complementos + extraDelPeriodo);

  const detalleSs = fiscales.parametros.map((p) => {
    const pctTrabajador = toNumber(p.porcentaje_trabajador);
    const pctEmpresa = toNumber(p.porcentaje_empresa);
    return {
      concepto: String(p.concepto),
      porcentaje_trabajador: pctTrabajador,
      porcentaje_empresa: pctEmpresa,
      trabajador: round2(bruto * (pctTrabajador / 100)),
      empresa: round2(bruto * (pctEmpresa / 100)),
    };
  });
  const ssTrabajador = round2(detalleSs.reduce((acc, item) => acc + item.trabajador, 0));
  const ssEmpresa = round2(detalleSs.reduce((acc, item) => acc + item.empresa, 0));

  const descendientes = toNumber(perfil?.numero_descendientes);
  const discapacidad = Boolean(perfil?.discapacidad);
  const grado = toNumber(perfil?.grado_discapacidad);
  let minimo = 5550;
  if (descendientes > 0) minimo += descendientes * 2400;
  if (discapacidad) minimo += grado >= 65 ? 9000 : 3000;

  let irpf = 0;
  let baseAnual = 0;
  let origenIrpf = 'tramos';
  if (retencionManual != null && retencionManual >= 0) {
    irpf = round2(bruto * (retencionManual / 100));
    origenIrpf = 'manual';
  } else {
    const pagasAnuales = prorrateadas ? numeroPagas : 12;
    baseAnual = Math.max(0, (bruto - ssTrabajador) * pagasAnuales - minimo);
    const irpfAnualCuota = irpfAnual(
      baseAnual,
      fiscales.tramos.map((t) => ({
        base_minima: toNumber(t.base_minima),
        base_maxima: t.base_maxima == null ? null : toNumber(t.base_maxima),
        tipo_porcentaje: toNumber(t.tipo_porcentaje),
      })),
    );
    irpf = round2(irpfAnualCuota / pagasAnuales);
  }

  const totalDeducciones = round2(ssTrabajador + irpf + otrasDeducciones);
  const neto = round2(bruto - totalDeducciones);

  const desglose = [
    { apartado: 'Devengo', concepto: 'Salario base', importe: salarioBase },
    { apartado: 'Devengo', concepto: 'Complementos', importe: complementos },
    {
      apartado: 'Devengo',
      concepto: prorrateadas ? 'Pagas extra prorrateadas' : 'Pagas extraordinarias',
      importe: extraDelPeriodo,
    },
    { apartado: 'Devengo', concepto: 'Salario bruto', importe: bruto },
    ...detalleSs.map((item) => ({
      apartado: 'Cotizaciones',
      concepto: `${item.concepto} (${item.porcentaje_trabajador} %)`,
      importe: item.trabajador,
    })),
    {
      apartado: 'Retenciones',
      concepto: origenIrpf === 'manual' ? `IRPF (${retencionManual} %)` : 'IRPF según tramos',
      importe: irpf,
    },
    { apartado: 'Deducciones', concepto: 'Otras deducciones', importe: otrasDeducciones },
    { apartado: 'Resultado', concepto: 'Total deducciones', importe: totalDeducciones },
    { apartado: 'Resultado', concepto: 'Salario neto estimado', importe: neto },
  ];

  return {
    tipo: 'avanzado' as const,
    ejercicio: fiscales.ejercicio,
    sueldo_hora: sueldoHora,
    horas,
    salario_base: salarioBase,
    porcentaje_jornada: porcentajeJornada,
    numero_pagas: numeroPagas,
    numero_pagas_extra: Math.max(0, numeroPagas - 12),
    prorrateadas,
    complementos,
    pagas_extra: extraDelPeriodo,
    otras_deducciones: otrasDeducciones,
    retencion_irpf: retencionManual,
    contrato: {
      id_contrato: contrato.id_contrato,
      id_tipo_contrato: contrato.id_tipo_contrato,
      tipo_contrato: contrato.tipo_contrato,
      tipo_jornada: contrato.tipo_jornada,
      grupo_cotizacion: contrato.grupo_cotizacion,
      categoria_profesional: contrato.categoria_profesional,
    },
    perfil: perfil
      ? {
          situacion_familiar: perfil.situacion_familiar,
          numero_descendientes: descendientes,
          discapacidad,
          grado_discapacidad: grado,
        }
      : null,
    bruto,
    seguridad_social: {
      trabajador: ssTrabajador,
      empresa: ssEmpresa,
      detalle: detalleSs,
    },
    irpf: {
      origen: origenIrpf,
      porcentaje: retencionManual,
      minimo_personal: minimo,
      base_anual: round2(baseAnual),
      cuota_mensual: irpf,
    },
    total_deducciones: totalDeducciones,
    neto,
    desglose,
    avisos,
  };
}

async function guardarNomina(
  idUsuario: number,
  calculo: Awaited<ReturnType<typeof calcularAvanzado>>,
  tipo: 'rapido' | 'avanzado',
  idNomina?: number,
) {
  const hoy = new Date();
  const inicio = new Date(hoy.getFullYear(), hoy.getMonth(), 1).toISOString().slice(0, 10);
  const fin = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).toISOString().slice(0, 10);
  const ids = await conceptoIds();

  let nominaId = idNomina;
  if (nominaId) {
    const own = await query<RowDataPacket[]>(
      'SELECT id_nomina FROM nominas WHERE id_nomina = :id AND id_usuario = :idUsuario LIMIT 1',
      { id: nominaId, idUsuario },
    );
    if (!own.length) {
      throw Object.assign(new Error('No puedes modificar este cálculo'), { status: 403 });
    }
    await query(
      `UPDATE nominas
       SET id_contrato = :idContrato,
           fecha_inicio_periodo = :inicio,
           fecha_fin_periodo = :fin,
           tipo_paga = :tipo,
           numero_pagas_extra = :extras,
           prorrateadas = :prorrateadas,
           estado = 'calculada',
           total_devengado = :bruto,
           total_deducciones = :deducciones,
           salario_neto = :neto
       WHERE id_nomina = :id`,
      {
        id: nominaId,
        idContrato: calculo.contrato.id_contrato,
        inicio,
        fin,
        tipo,
        extras: calculo.numero_pagas_extra,
        prorrateadas: calculo.prorrateadas,
        bruto: calculo.bruto,
        deducciones: calculo.total_deducciones,
        neto: calculo.neto,
      },
    );
    await query('DELETE FROM nomina_conceptos WHERE id_nomina = :id', { id: nominaId });
    await query('DELETE FROM deducciones WHERE id_nomina = :id', { id: nominaId });
  } else {
    const result = await query<ResultSetHeader>(
      `INSERT INTO nominas
        (id_usuario, id_contrato, fecha_inicio_periodo, fecha_fin_periodo, tipo_paga,
         numero_pagas_extra, prorrateadas, estado, total_devengado, total_deducciones, salario_neto)
       VALUES
        (:idUsuario, :idContrato, :inicio, :fin, :tipo,
         :extras, :prorrateadas, 'calculada', :bruto, :deducciones, :neto)`,
      {
        idUsuario,
        idContrato: calculo.contrato.id_contrato,
        inicio,
        fin,
        tipo,
        extras: calculo.numero_pagas_extra,
        prorrateadas: calculo.prorrateadas,
        bruto: calculo.bruto,
        deducciones: calculo.total_deducciones,
        neto: calculo.neto,
      },
    );
    nominaId = result.insertId;
  }

  async function addConcepto(tipoConcepto: string, cantidad: number, importe: number) {
    const idConcepto = ids[tipoConcepto];
    if (!idConcepto) return;
    if (importe <= 0 && tipoConcepto !== 'salario_base') return;
    await query(
      `INSERT INTO nomina_conceptos (id_nomina, id_concepto_retributivo, cantidad, importe)
       VALUES (:idNomina, :idConcepto, :cantidad, :importe)`,
      { idNomina: nominaId, idConcepto, cantidad, importe },
    );
  }

  await addConcepto('salario_base', calculo.horas || 1, calculo.salario_base);
  await addConcepto('complemento', 1, calculo.complementos);
  await addConcepto('paga_extra', 1, calculo.pagas_extra);

  await query(
    `INSERT INTO deducciones (id_nomina, tipo, descripcion, importe)
     VALUES
      (:idNomina, 'ss', 'Cotizaciones Seguridad Social (trabajador)', :ss),
      (:idNomina, 'irpf', 'Retención IRPF', :irpf),
      (:idNomina, 'otras', 'Otras deducciones', :otras)`,
    {
      idNomina: nominaId,
      ss: calculo.seguridad_social.trabajador,
      irpf: calculo.irpf.cuota_mensual,
      otras: calculo.otras_deducciones,
    },
  );

  return { id_nomina: nominaId };
}

function httpError(res: { status: (code: number) => { json: (body: unknown) => void } }, error: unknown) {
  const err = error as { status?: number; message?: string };
  if (err.status) {
    res.status(err.status).json({ error: err.message });
    return true;
  }
  return false;
}

router.get('/parametros', async (_req, res) => {
  const fiscales = await loadFiscalParams();
  res.json({
    ejercicio: fiscales.ejercicio,
    cotizaciones: fiscales.parametros,
    tramos_irpf: fiscales.tramos,
    avisos: fiscales.avisos,
    origen: 'Tablas parametros_cotizacion, configuracion_irpf y tramos_irpf. Se pueden actualizar sin cambiar el código.',
  });
});

router.post('/simple', async (req, res) => {
  const sueldoHora = toNumber(req.body?.sueldo_hora);
  const horas = toNumber(req.body?.horas);

  if (sueldoHora <= 0 || horas <= 0) {
    res.status(400).json({ error: 'Indica un sueldo por hora y un número de horas mayores que 0' });
    return;
  }

  const bruto = round2(sueldoHora * horas);
  res.json({
    tipo: 'rapido',
    sueldo_hora: sueldoHora,
    horas,
    formula: `${sueldoHora} €/hora × ${horas} horas = ${bruto.toFixed(2)} €`,
    bruto,
    total_deducciones: 0,
    neto: bruto,
    desglose: [{ apartado: 'Resultado', concepto: 'Salario correspondiente', importe: bruto }],
    aviso: 'Cálculo rápido: salario = sueldo por hora × horas. El cálculo avanzado aplica cotizaciones e IRPF de la base de datos.',
  });
});

async function handleAvanzado(req: { body: AvanzadoBody & { guardar?: unknown; id_nomina?: unknown } }, res: import('express').Response) {
  const idUsuario = res.locals.auth.id_usuario as number;
  try {
    const calculo = await calcularAvanzado(idUsuario, req.body ?? {});
    let nominaGuardada: { id_nomina: number } | null = null;
    if (asBool(req.body?.guardar) || req.body?.id_nomina) {
      nominaGuardada = await guardarNomina(
        idUsuario,
        calculo,
        'avanzado',
        toNumber(req.body?.id_nomina) || undefined,
      );
    }
    res.json({ ...calculo, nomina_guardada: nominaGuardada });
  } catch (error) {
    if (!httpError(res, error)) throw error;
  }
}

router.post('/avanzado', authRequired, handleAvanzado);
router.post('/preciso', authRequired, handleAvanzado);

router.get('/historial', authRequired, async (_req, res) => {
  const idUsuario = res.locals.auth.id_usuario as number;
  const rows = await query<RowDataPacket[]>(
    `SELECT id_nomina, tipo_paga, fecha_calculo, fecha_inicio_periodo, fecha_fin_periodo,
            total_devengado, total_deducciones, salario_neto, numero_pagas_extra, prorrateadas, estado
     FROM nominas
     WHERE id_usuario = :id
     ORDER BY fecha_calculo DESC, id_nomina DESC`,
    { id: idUsuario },
  );
  res.json(
    rows.map((row) => ({
      id_nomina: row.id_nomina,
      fecha: row.fecha_calculo,
      tipo: row.tipo_paga === 'rapido' ? 'rapido' : 'avanzado',
      salario_bruto: toNumber(row.total_devengado),
      deducciones: toNumber(row.total_deducciones),
      neto: toNumber(row.salario_neto),
      periodo: {
        inicio: row.fecha_inicio_periodo,
        fin: row.fecha_fin_periodo,
      },
    })),
  );
});

router.get('/historial/:id', authRequired, async (req, res) => {
  const idUsuario = res.locals.auth.id_usuario as number;
  const nominas = await query<RowDataPacket[]>(
    `SELECT n.*, tc.nombre AS tipo_contrato
     FROM nominas n
     JOIN contratos c ON c.id_contrato = n.id_contrato
     JOIN tipos_contrato tc ON tc.id_tipo_contrato = c.id_tipo_contrato
     WHERE n.id_nomina = :id AND n.id_usuario = :idUsuario
     LIMIT 1`,
    { id: req.params.id, idUsuario },
  );
  if (!nominas.length) {
    res.status(404).json({ error: 'Cálculo no encontrado' });
    return;
  }

  const [conceptos, deducciones] = await Promise.all([
    query<RowDataPacket[]>(
      `SELECT nc.*, cr.nombre, cr.tipo
       FROM nomina_conceptos nc
       JOIN conceptos_retributivos cr ON cr.id_concepto = nc.id_concepto_retributivo
       WHERE nc.id_nomina = :id`,
      { id: req.params.id },
    ),
    query<RowDataPacket[]>(
      'SELECT * FROM deducciones WHERE id_nomina = :id',
      { id: req.params.id },
    ),
  ]);

  const nomina = nominas[0];
  res.json({
    id_nomina: nomina.id_nomina,
    fecha: nomina.fecha_calculo,
    tipo: nomina.tipo_paga === 'rapido' ? 'rapido' : 'avanzado',
    salario_bruto: toNumber(nomina.total_devengado),
    deducciones_total: toNumber(nomina.total_deducciones),
    neto: toNumber(nomina.salario_neto),
    numero_pagas: 12 + toNumber(nomina.numero_pagas_extra),
    prorrateadas: Boolean(nomina.prorrateadas),
    tipo_contrato: nomina.tipo_contrato,
    periodo: {
      inicio: nomina.fecha_inicio_periodo,
      fin: nomina.fecha_fin_periodo,
    },
    conceptos,
    deducciones,
  });
});

router.put('/historial/:id', authRequired, async (req, res) => {
  const idUsuario = res.locals.auth.id_usuario as number;
  try {
    const calculo = await calcularAvanzado(idUsuario, req.body ?? {});
    const guardada = await guardarNomina(idUsuario, calculo, 'avanzado', Number(req.params.id));
    res.json({ ...calculo, nomina_guardada: guardada });
  } catch (error) {
    if (!httpError(res, error)) throw error;
  }
});

router.delete('/historial/:id', authRequired, async (req, res) => {
  const idUsuario = res.locals.auth.id_usuario as number;
  const result = await query<ResultSetHeader>(
    'DELETE FROM nominas WHERE id_nomina = :id AND id_usuario = :idUsuario',
    { id: req.params.id, idUsuario },
  );
  if (!result.affectedRows) {
    res.status(404).json({ error: 'Cálculo no encontrado' });
    return;
  }
  res.status(204).send();
});

export default router;
