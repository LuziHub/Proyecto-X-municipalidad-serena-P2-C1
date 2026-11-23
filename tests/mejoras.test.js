'use strict';
// Mejoras pedidas en la revisión con la Municipalidad:
//   · RUT obligatorio en atenciones y exigido por la regla 2 en gestiones
//   · Directiva de las organizaciones comunitarias
//   · No se puede agendar una fecha de compromiso que ya pasó
//   · Período vigente visible para cualquier usuario autenticado
const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevo } = require('./helpers/entorno');
const { main } = require('../scripts/preparar-demo');
const preparar = require('../scripts/preparar-matriz');
const { hoyChile } = require('../src/utils/fechas');

const CLAVE = 'Demo2026x';
const silencio = () => {};
const dos = n => String(n).padStart(2, '0');
const sumar = (f, n) => { const d = new Date(`${f}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())}`; };

async function conMatriz() {
  const c = await nuevo();
  await main({ aplicar: true, forzar: false, claveDemo: CLAVE }, silencio);
  await preparar.main({ aplicar: true, claveDemo: CLAVE, datosDemo: false }, silencio);
  c.hoy = hoyChile();
  c.db.sqlite.prepare('UPDATE periodos SET fecha_inicio = ?, fecha_fin = ?').run(sumar(c.hoy, -60), sumar(c.hoy, 60));
  c.u = {};
  for (const k of ['apoyo', 'organizaciones', 'delegado', 'coordinador', 'consultor']) {
    const r = await c.login(`${k}@demo.sgr.cl`, CLAVE);
    assert.equal(r.statusCode, 200, k);
    c.u[k] = { token: r.cuerpo.token, id: r.cuerpo.user.id };
  }
  c.item = codigo => c.db.sqlite.prepare('SELECT id_item FROM items_metas WHERE codigo = ?').get(codigo).id_item;
  c.post = (q, ruta, body) => c.llamar('POST', ruta, { token: c.u[q].token, body });
  c.get = (q, ruta) => c.llamar('GET', ruta, { token: c.u[q].token });
  c.put = (q, ruta, body) => c.llamar('PUT', ruta, { token: c.u[q].token, body });
  c.del = (q, ruta) => c.llamar('DELETE', ruta, { token: c.u[q].token });
  return c;
}
const ges = (c, extra = {}) => ({
  fecha_gestion: c.hoy, actividad: 'Atención de vecino en mesón', id_item: c.item('ATN-USU'),
  contacto_nombre: 'Vecino de Ejemplo', contacto_telefono: '+56912345678', contacto_rut: '12345678-5', ...extra
});

// ─── RUT ─────────────────────────────────────────────────────────────────────

test('atención: el RUT del solicitante es obligatorio y se valida el dígito verificador', async () => {
  const c = await nuevo();
  const base = { solicitante: 'Mario Gómez', id_tipo: 1, id_sub_atencion: 1, descripcion: 'Poste con luz intermitente' };
  const crear = body => c.llamar('POST', '/atenciones', { token: c.tok.ana, body });

  // sin RUT no se puede registrar: es lo que evita repetir la misma consulta sin identificar a nadie
  assert.equal((await crear(base)).statusCode, 400);
  // dígito verificador incorrecto
  assert.equal((await crear({ ...base, rut_solicitante: '12345678-9' })).statusCode, 400);
  // formato inválido
  assert.equal((await crear({ ...base, rut_solicitante: 'no es un rut' })).statusCode, 400);

  // válido, con puntos y en minúscula: se normaliza a 12345678-5
  const ok = await crear({ ...base, rut_solicitante: '12.345.678-5' });
  assert.equal(ok.statusCode, 201);
  const fila = c.db.sqlite.prepare('SELECT rut_solicitante FROM atenciones_ciudadanas WHERE id_atencion = ?').get(ok.cuerpo.id);
  assert.equal(fila.rut_solicitante, '12345678-5');
});

test('regla 2: en los ítems que exigen contacto, sin RUT la gestión se guarda pero no puntúa', async () => {
  const c = await conMatriz();

  const sinRut = await c.post('apoyo', '/gestiones', ges(c, { contacto_rut: undefined }));
  assert.equal(sinRut.statusCode, 201);
  assert.equal(sinRut.cuerpo.puntua, false);
  assert.match(sinRut.cuerpo.aviso, /RUT/);

  // con RUT sí puntúa
  const conRut = await c.post('apoyo', '/gestiones', ges(c));
  assert.equal(conRut.cuerpo.puntua, true);

  // un RUT inválido no se acepta siquiera
  assert.equal((await c.post('apoyo', '/gestiones', ges(c, { contacto_rut: '12345678-9' }))).statusCode, 400);

  // en un ítem que NO exige contacto, la falta de RUT no afecta
  const inv = await c.post('apoyo', '/gestiones', ges(c, {
    id_item: c.item('INF-INV'), actividad: 'Informe de inventario',
    contacto_nombre: undefined, contacto_telefono: undefined, contacto_rut: undefined
  }));
  assert.equal(inv.cuerpo.puntua, true);
});

// ─── Directiva de las organizaciones ─────────────────────────────────────────

test('directiva: se registra por organización y solo quien tiene el permiso la mantiene', async () => {
  const c = await conMatriz();
  // el catálogo lo mantiene la jefatura; la directiva, Organizaciones Comunitarias
  const org = (await c.post('delegado', '/organizaciones', { nombre: 'Junta de Vecinos Las Compañías', territorio: 'CIAS' })).cuerpo.id;

  const pres = await c.post('organizaciones', '/directiva', { id_organizacion: org, cargo: 'Presidente', nombre: 'Ana Presidenta', rut: '12345678-5', telefono: '+56912345678' });
  assert.equal(pres.statusCode, 201);
  const sec = await c.post('organizaciones', '/directiva', { id_organizacion: org, cargo: 'Secretario', nombre: 'Bruno Secretario' });
  assert.equal(sec.statusCode, 201);

  // el listado trae el nombre de la organización y su territorio
  const lista = await c.get('organizaciones', '/directiva');
  assert.equal(lista.statusCode, 200);
  assert.equal(lista.cuerpo.data.length, 2);
  assert.equal(lista.cuerpo.data[0].organizacion, 'Junta de Vecinos Las Compañías');
  assert.equal(lista.cuerpo.data[0].territorio, 'CIAS');

  // cargo fuera de la lista y organización inexistente se rechazan
  assert.equal((await c.post('organizaciones', '/directiva', { id_organizacion: org, cargo: 'Rey', nombre: 'Nadie' })).statusCode, 400);
  assert.equal((await c.post('organizaciones', '/directiva', { id_organizacion: 9999, cargo: 'Director', nombre: 'Nadie' })).statusCode, 400);

  // el consultor solo lee
  assert.equal((await c.get('consultor', '/directiva')).statusCode, 200);
  assert.equal((await c.post('consultor', '/directiva', { id_organizacion: org, cargo: 'Director', nombre: 'No debería' })).statusCode, 403);

  // el apoyo administrativo consulta pero no modifica
  assert.equal((await c.post('apoyo', '/directiva', { id_organizacion: org, cargo: 'Director', nombre: 'Tampoco' })).statusCode, 403);
});

// ─── Fecha de compromiso ─────────────────────────────────────────────────────

test('tubo: no se puede agendar un compromiso en una fecha que ya pasó', async () => {
  const c = await conMatriz();

  const ayer = sumar(c.hoy, -1);
  const pasado = await c.post('organizaciones', '/tubo', { titulo: 'Visita a la junta de vecinos', solicitante: 'Junta Norte', fecha_compromiso: ayer });
  assert.equal(pasado.statusCode, 422);
  assert.match(pasado.cuerpo.message, /no puede ser anterior a hoy/i);

  // hoy y el futuro sí se aceptan
  assert.equal((await c.post('organizaciones', '/tubo', { titulo: 'Visita de hoy', solicitante: 'Junta Norte', fecha_compromiso: c.hoy })).statusCode, 201);
  const t = await c.post('organizaciones', '/tubo', { titulo: 'Visita futura', solicitante: 'Junta Sur', fecha_compromiso: sumar(c.hoy, 10) });
  assert.equal(t.statusCode, 201);

  // tampoco se puede mover hacia atrás al editar
  assert.equal((await c.put('organizaciones', `/tubo/${t.cuerpo.id}`, { fecha_compromiso: ayer })).statusCode, 422);
  // moverla hacia adelante sí
  assert.equal((await c.put('organizaciones', `/tubo/${t.cuerpo.id}`, { fecha_compromiso: sumar(c.hoy, 20) })).statusCode, 200);
  // editar otro campo sin tocar la fecha no se bloquea
  assert.equal((await c.put('organizaciones', `/tubo/${t.cuerpo.id}`, { avance: 'Se coordinó con la directiva.' })).statusCode, 200);
});

// ─── Período vigente ─────────────────────────────────────────────────────────

test('período vigente: lo ve cualquier usuario autenticado, con el avance del trimestre', async () => {
  const c = await conMatriz();

  const r = await c.get('apoyo', '/periodo-vigente');
  assert.equal(r.statusCode, 200);
  assert.ok(r.cuerpo.data, 'debe haber un período activo');
  assert.equal(r.cuerpo.data.dias, 121);            // 60 días antes + hoy + 60 después
  assert.equal(r.cuerpo.data.transcurridos, 61);
  assert.ok(r.cuerpo.data.objetivo > 0 && r.cuerpo.data.objetivo <= 1);
  assert.equal(r.cuerpo.data.max_gestiones_dia, 7);

  // también lo ve un rol de solo lectura, porque es contexto y no un módulo
  assert.equal((await c.get('consultor', '/periodo-vigente')).statusCode, 200);

  // sin token, no
  assert.equal((await c.llamar('GET', '/periodo-vigente', {})).statusCode, 401);

  // si no hay período que contenga hoy, responde null en vez de fallar
  c.db.sqlite.prepare('UPDATE periodos SET fecha_inicio = ?, fecha_fin = ?').run(sumar(c.hoy, -200), sumar(c.hoy, -100));
  const vacio = await c.get('apoyo', '/periodo-vigente');
  assert.equal(vacio.statusCode, 200);
  assert.equal(vacio.cuerpo.data, null);
});
