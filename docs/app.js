'use strict';
/*
 * Evergreen Love Studio — editor paramétrico para corte láser (xTool P2S).
 * Todo funciona en el navegador: sin servidor, sin cuentas.
 * La geometría interna siempre está en milímetros; el documento puede trabajar en mm o pulgadas.
 */
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const $ = (s, r = document) => r.querySelector(s);
  const STORE_KEY = 'creaciones-evergreen:doc';
  const UNITS_KEY = 'creaciones-evergreen:units';
  const CL = window.ClipperLib; // lib/clipper.js (uniones, restas y contornos)

  /* ================= Expresiones ================= */
  const DEG = Math.PI / 180;
  const FUNCS = {
    sin: a => Math.sin(a * DEG), cos: a => Math.cos(a * DEG), tan: a => Math.tan(a * DEG),
    asin: a => Math.asin(a) / DEG, acos: a => Math.acos(a) / DEG, atan: a => Math.atan(a) / DEG,
    sqrt: Math.sqrt, raiz: Math.sqrt, abs: Math.abs, min: Math.min, max: Math.max,
    round: (a, d = 0) => Math.round(a * 10 ** d) / 10 ** d,
    floor: Math.floor, ceil: Math.ceil,
  };
  FUNCS.redondear = FUNCS.round; FUNCS.piso = FUNCS.floor; FUNCS.techo = FUNCS.ceil;
  const CONSTS = { pi: Math.PI };
  // Unidades: los números sin sufijo están en la unidad del documento; "3mm", "1/8in" o '2"' se convierten solos.
  const UNIT_MM = { mm: 1, cm: 10, in: 25.4, pulg: 25.4, '"': 25.4 };
  const UNIT_RE = /^\s*(mm|cm|in|pulg|")(?![\wÀ-ɏ])/;
  const FRAC_RE = /^\s*\/\s*(\d+\.?\d*)\s*(mm|cm|in|pulg|")(?![\wÀ-ɏ])/;
  let unitMM = 1; // mm por unidad del documento
  // Máquina: xTool P2S (área con listones / con panel de panal)
  const BEDS = [
    { label: 'xTool P2S · listones (600 × 305 mm)', w: 600, h: 305 },
    { label: 'xTool P2S · panal (556 × 280 mm)', w: 556, h: 280 },
  ];
  const isIdStart = c => /[A-Za-z_À-ɏ]/.test(c);
  const isIdChar = c => /[\wÀ-ɏ]/.test(c);
  const NAME_RE = /^[A-Za-z_À-ɏ][\wÀ-ɏ]*$/;

  function evalExpr(src, vars) {
    const s = String(src);
    let i = 0;
    const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
    const expr = () => {
      let v = term();
      for (;;) {
        ws();
        if (s[i] === '+') { i++; v += term(); }
        else if (s[i] === '-') { i++; v -= term(); }
        else return v;
      }
    };
    const term = () => {
      let v = unary();
      for (;;) {
        ws();
        if (s[i] === '*') { i++; v *= unary(); }
        else if (s[i] === '/') { i++; v /= unary(); }
        else if (s[i] === '%') { i++; v %= unary(); }
        else return v;
      }
    };
    const unary = () => {
      ws();
      if (s[i] === '-') { i++; return -unary(); }
      if (s[i] === '+') { i++; return unary(); }
      const b = primary();
      ws();
      if (s[i] === '^') { i++; return Math.pow(b, unary()); }
      return b;
    };
    const primary = () => {
      ws();
      const c = s[i];
      if (c === '(') {
        i++; const v = expr(); ws();
        if (s[i] !== ')') throw new Error('falta ")"');
        i++; return v;
      }
      const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
      if (m) {
        i += m[0].length;
        const v = parseFloat(m[0]);
        const fr = FRAC_RE.exec(s.slice(i));
        if (fr) { i += fr[0].length; return v / parseFloat(fr[1]) * UNIT_MM[fr[2]] / unitMM; }
        const u = UNIT_RE.exec(s.slice(i));
        if (u) { i += u[0].length; return v * UNIT_MM[u[1]] / unitMM; }
        return v;
      }
      if (c && isIdStart(c)) {
        let j = i + 1;
        while (j < s.length && isIdChar(s[j])) j++;
        const name = s.slice(i, j); i = j; ws();
        if (s[i] === '(') {
          i++; const args = []; ws();
          if (s[i] !== ')') {
            for (;;) { args.push(expr()); ws(); if (s[i] === ',') { i++; continue; } break; }
          }
          if (s[i] !== ')') throw new Error('falta ")"');
          i++;
          const f = FUNCS[name.toLowerCase()];
          if (!f) throw new Error('función desconocida: ' + name);
          return f(...args);
        }
        if (Object.prototype.hasOwnProperty.call(vars, name)) return vars[name];
        if (CONSTS[name.toLowerCase()] !== undefined) return CONSTS[name.toLowerCase()];
        throw new Error('no existe "' + name + '"');
      }
      throw new Error(c ? 'símbolo inesperado "' + c + '"' : 'expresión incompleta');
    };
    if (!s.trim()) throw new Error('vacío');
    const v = expr(); ws();
    if (i < s.length) throw new Error('símbolo inesperado "' + s[i] + '"');
    if (!Number.isFinite(v)) throw new Error('resultado no válido');
    return v;
  }

  const fmt = (n, dec = 4) => String(Math.round(n * 10 ** dec) / 10 ** dec);
  const isInch = () => doc.units === 'in';
  const unitLabel = () => isInch() ? 'in' : 'mm';
  // Valor "redondo" para la unidad actual a partir de mm (pulgadas: al 1/8" más cercano)
  const nice = mm => isInch() ? fmt(Math.max(0.125, Math.round(mm / 25.4 * 8) / 8)) : fmt(mm);
  // Muestra una longitud (en unidades del documento) también en la otra unidad
  const otherUnit = v => isInch() ? `${fmt(v * 25.4, 2)} mm` : `${fmt(v / 25.4, 3)} in`;
  const isNumeric = s => /^\s*-?(\d+\.?\d*|\.\d+)\s*$/.test(s);
  const r4 = n => Math.round(n * 10000) / 10000;

  // Mueve una expresión por "d" (unidades del documento) sin perder la fórmula.
  function shiftExpr(expr, d) {
    if (!d) return expr;
    if (isNumeric(expr)) return fmt(parseFloat(expr) + d);
    const m = /^(.*?)\s*([+-])\s*(\d+\.?\d*)\s*$/.exec(expr);
    if (m && m[1] && !/[+\-*/^%(,]\s*$/.test(m[1])) {
      const v = (m[2] === '+' ? 1 : -1) * parseFloat(m[3]) + d;
      if (Math.abs(v) < 1e-9) return m[1];
      return `${m[1]} ${v > 0 ? '+' : '-'} ${fmt(Math.abs(v))}`;
    }
    return `${expr} ${d > 0 ? '+' : '-'} ${fmt(Math.abs(d))}`;
  }

  /* ================= Tipos de figura ================= */
  const OPS = { corte: 'Corte', grabado: 'Grabado', marcado: 'Marcado' };
  const IMPORT_OPS = { archivo: 'Según colores del archivo', ...OPS };
  const EDGE_OPTS = { plano: 'Plano', dedos: 'Dedos (salen)', ranuras: 'Ranuras (entran)' };
  const MODES = { grupo: 'Solo agrupar', unir: 'Unir', restar: 'Restar', intersectar: 'Intersectar', excluir: 'Excluir (quita lo que se cruza)' };
  const REP_OPTS = { no: 'Sin repetir', fila: 'En fila', cuadricula: 'Cuadrícula', circular: 'Circular' };
  const JOINT_OPTS = { dedos: 'Con dedos (finger joint)', planas: 'Sin dedos (para pegar)' };
  const LID_OPTS = { si: 'Con tapa', deslizante: 'Tapa deslizante', bisagra: 'Tapa con lengüeta que sobresale por atrás (soporte de bisagra) y cubierta aparte', pivote: 'Tapa con bisagra de espigas (gira en agujeros de los lados)', pivoteLengua: 'Tapa con espigas laterales y lengüeta al frente (agarradera)', vivo: 'Tapa unida a la base con bisagra viva (una sola plancha)', libro: 'Caja libro: placa con bisagra viva y paredes que se paran en ranuras', no: 'Abierta' };
  const GRIP_OPTS = { si: 'Con hueco para el dedo', no: 'Sin hueco' };
  const DRAWER_OPTS = { no: 'Sin cajón', si: 'Con cajón' };
  const ENGRAVE_OPTS = { auto: 'Automático', tapa: 'Tapa', frente: 'Frente', cajon: 'Frente del cajón' };
  const ENGRAVE_TARGETS = { tapa: ['Cubierta de la tapa', 'Tapa deslizante', 'Tapa', 'Mueble techo'], frente: ['Frente', 'Frente decorativo'], cajon: ['Frente decorativo'] };
  const SLIDE_KEYS = new Set(['borde', 'holgura', 'agarre']);
  const DIM_OPTS = { exteriores: 'Exteriores', interiores: 'Interiores' };
  const ROT = ['rot', 'Rotación °'];
  const TYPES = {
    rect: { label: 'Rectángulo', props: [['x', 'X'], ['y', 'Y'], ['w', 'Ancho'], ['h', 'Alto'], ['r', 'Radio esquinas'], ROT] },
    circle: { label: 'Círculo', props: [['x', 'Centro X'], ['y', 'Centro Y'], ['d', 'Diámetro'], ROT] },
    polygon: { label: 'Polígono', props: [['x', 'Centro X'], ['y', 'Centro Y'], ['d', 'Diámetro'], ['n', 'Lados'],
      ['forma', 'Forma', { poligono: 'Polígono regular', estrella: 'Estrella' }], ['profEst', 'Profundidad de las puntas %'], ['redond', 'Redondear puntas'], ROT] },
    line: { label: 'Línea', open: true, props: [['x', 'X inicio'], ['y', 'Y inicio'], ['x2', 'X final'], ['y2', 'Y final']] },
    text: { label: 'Texto', open: true, props: [['texto', 'Texto', 'text'], ['fuente', 'Tipografía', 'font'], ['x', 'X'], ['y', 'Y (base)'], ['tam', 'Tamaño'],
      ['curva', 'Forma del texto', { no: 'Recto', arriba: 'Arco hacia arriba', abajo: 'Arco hacia abajo', trazo: 'Sobre un trazo (curva, línea o figura)' }], ['radioC', 'Radio del arco'],
      ['trazo', 'Trazo donde va el texto', 'shape'], ['desde', 'Distancia desde el inicio del trazo'], ['sepTrazo', 'Separación del trazo (hacia arriba)'], ['espaciado', 'Espaciado extra entre letras'], ROT] },
    panel: {
      label: 'Panel con dedos',
      props: [['x', 'X'], ['y', 'Y'], ['w', 'Ancho'], ['h', 'Alto'], ['t', 'Grosor material'],
        ['dedoModo', 'Dedos', { ancho: 'Por ancho de dedo', cantidad: 'Por cantidad' }], ['dedo', 'Ancho de dedo'],
        ['nH', 'Dedos arriba y abajo'], ['nV', 'Dedos a los lados'],
        ['kerf', 'Kerf (corte)'], ['top', 'Borde superior', 'edge'], ['right', 'Borde derecho', 'edge'],
        ['bottom', 'Borde inferior', 'edge'], ['left', 'Borde izquierdo', 'edge'], ROT],
    },
    hinge: {
      label: 'Bisagra viva', open: true,
      props: [['x', 'X'], ['y', 'Y'], ['w', 'Ancho'], ['h', 'Alto'], ['largo', 'Largo de corte'], ['puente', 'Puente'], ['paso', 'Separación líneas'], ROT],
    },
    box: {
      label: 'Caja', noOffset: true,
      props: [['pared', 'Uso', { no: 'Caja normal', si: 'Bandeja de pared (TypeTray)' }], ['colgar', 'Agujeros para colgar', { si: 'Con agujeros', no: 'Sin agujeros' }],
        ['uniones', 'Uniones', JOINT_OPTS], ['dedoModo', 'Dedos', { ancho: 'Por ancho de dedo', cantidad: 'Por cantidad' }],
        ['nAncho', 'Dedos a lo ancho'], ['nProf', 'Dedos a lo profundo'], ['nAlto', 'Dedos a lo alto'], ['cajon', 'Cajón', DRAWER_OPTS], ['nCaj', 'Cantidad de cajones'], ['holguraC', 'Holgura cajón'], ['tapa', 'Tapa', LID_OPTS],
        ['cubierta', 'Cubierta de otra madera', { no: 'Sin cubierta', si: 'Con cubierta (paneles lisos, sin dedos)' }], ['grosorCub', 'Grosor de la cubierta'], ['cubiertaCaras', 'Caras con cubierta', { todas: 'Todas las caras', paredes: 'Solo las paredes (sin tapa)', frente: 'Solo el frente' }], ['cubiertaLargas', 'Cubiertas más largas', { lados: 'Los lados (izquierdo y derecho)', frente: 'Frente y atrás' }],
        ['borde', 'Borde sobre la tapa'], ['holgura', 'Holgura ranura / tapa'], ['lengua', 'Ancho de la lengüeta (vacío = automático)'], ['bvAncho', 'Ancho de la banda de la bisagra (vacío = alto + 2 grosores)'], ['bvLargo', 'Bisagra viva: largo de cada corte'], ['bvPuente', 'Bisagra viva: puente entre cortes'], ['bvPaso', 'Bisagra viva: separación entre líneas'], ['tapaCub', 'Cubierta aparte sobre la tapa', { si: 'Con cubierta aparte (más grande, se pega encima)', no: 'Sin cubierta aparte' }], ['grosorTapaCub', 'Grosor de esa cubierta (vacío = igual al grosor)'], ['agarre', 'Agarre', GRIP_OPTS], ['medidas', 'Medidas', DIM_OPTS],
        ['x', 'X'], ['y', 'Y'], ['ancho', 'Ancho'], ['profundo', 'Profundo'], ['alto', 'Alto'], ['t', 'Grosor material'],
        ['dedo', 'Ancho de dedo'], ['kerf', 'Kerf (corte)'], ['sep', 'Separación piezas'], ROT,
        ['divX', 'Compartimentos a lo ancho'], ['divZ', 'Compartimentos a lo profundo'], ['divH', 'Altura divisiones'],
        ['grabadoEn', 'Grabar en', ENGRAVE_OPTS], ['grabadoTexto', 'Texto', 'text'], ['grabadoFuente', 'Tipografía', 'font'], ['grabadoTam', 'Tamaño del texto'], ['logoTam', 'Ancho del logo']],
    },
    taper: {
      label: 'Caja cónica', noOffset: true,
      props: [['ancho', 'Ancho abajo'], ['prof', 'Largo abajo'], ['anchoArr', 'Ancho arriba'], ['largoArr', 'Largo arriba'], ['alto', 'Alto'],
        ['t', 'Grosor material'],
        ['uniones', 'Uniones', { planas: 'Para pegar (sin dedos)', esquinas: 'Dedos solo en las esquinas', dedos: 'Dedos en esquinas y base', custom: 'Elegir por esquina' }],
        ['cFI', 'Esquina Frente / Lado izq.', { si: 'Con dedos', no: 'Pegada' }], ['cFD', 'Esquina Frente / Lado der.', { si: 'Con dedos', no: 'Pegada' }],
        ['cAI', 'Esquina Atrás / Lado izq.', { si: 'Con dedos', no: 'Pegada' }], ['cAD', 'Esquina Atrás / Lado der.', { si: 'Con dedos', no: 'Pegada' }],
        ['baseDedos', 'Base', { si: 'Con pestañas', no: 'Pegada' }],
        ['dedoModo', 'Dedos', { ancho: 'Por ancho de dedo', cantidad: 'Por cantidad' }], ['dedo', 'Ancho de dedo'],
        ['nEsq', 'Dedos por esquina'], ['nBaseT', 'Pestañas de la base por lado'],
        ['nAnillos', 'Anillos de refuerzo'], ['bandaAnillo', 'Ancho del anillo'],
        ['tapa', 'Tapa', { no: 'Sin tapa', si: 'Con tapa' }],
        ['cubierta', 'Cubierta de otra madera', { no: 'Sin cubierta', si: 'Con cubierta (paneles lisos, sin dedos)' }], ['grosorCub', 'Grosor de la cubierta'], ['margenCub', 'Sobrante extra por lado (0 = al ras)'], ['cubiertaCaras', 'Caras con cubierta', { todas: 'Todas las caras', paredes: 'Solo las paredes (sin tapa)', frente: 'Solo el frente' }], ['cubiertaLargas', 'Cubiertas más largas', { lados: 'Los lados (izquierdo y derecho)', frente: 'Frente y atrás' }],
        ['kerf', 'Kerf (corte)'], ['sep', 'Separación piezas'],
        ['x', 'X'], ['y', 'Y'], ROT],
    },
    cone: {
      label: 'Cono con bisagra viva', noOffset: true,
      props: [['d', 'Diámetro abajo'], ['dArr', 'Diámetro arriba'], ['alto', 'Alto'], ['t', 'Grosor material'],
        ['largo', 'Largo de corte'], ['puente', 'Puente'], ['paso', 'Separación líneas'],
        ['cierre', 'Cierre', { si: 'Con pestañas (peine)', no: 'Liso (para pegar)' }], ['baseDisco', 'Base', { si: 'Con base redonda', no: 'Sin base' }],
        ['kerf', 'Kerf (corte)'], ['sep', 'Separación piezas'], ['x', 'X'], ['y', 'Y'], ROT],
    },
    basket: {
      label: 'Canasta', noOffset: true,
      props: [['ancho', 'Ancho'], ['alto', 'Alto'], ['profundo', 'Largo'], ['t', 'Grosor material'], ['radio', 'Radio del fondo'],
        ['nTab', 'Cantidad de tablillas'], ['sepTab', 'Separación tablillas'],
        ['asa', 'Asa', { si: 'Con asa en arco', no: 'Sin asa' }], ['asaAlto', 'Alto del asa'], ['asaArco', 'Curva del asa'], ['asaAncho', 'Ancho del asa'],
        ['asaTexto', 'Texto en el asa', 'text'], ['asaFuente', 'Tipografía del asa', 'font'],
        ['frente', 'Marco decorativo', { si: 'Con marco al frente', no: 'Sin marco' }], ['marco', 'Ancho del marco'],
        ['kerf', 'Kerf (corte)'], ['sep', 'Separación piezas'], ['x', 'X'], ['y', 'Y'], ROT],
    },
    planter: {
      label: 'Maceta / arreglo floral (living hinge)', noOffset: true,
      props: [['forma', 'Forma', { redonda: 'Redonda (cilindro)', media: 'Media redonda (pared recta atrás)' }], ['d', 'Diámetro'], ['alto', 'Alto'], ['t', 'Grosor material'],
        ['cierre', 'Cierre', { rompecabezas: 'Rompecabezas (cabeza redonda)', dedos: 'Dedos (finger joint)' }],
        ['dedo', 'Ancho de pestaña'], ['nTab', 'Pestañas de la base'], ['refuerzo', 'Refuerzo de base', { si: 'Con refuerzo (disco extra)', no: 'Sin refuerzo' }], ['nAros', 'Aros de refuerzo (0 a 3)'],
        ['largo', 'Largo de corte de la bisagra'], ['puente', 'Puente'], ['paso', 'Separación líneas'],
        ['kerf', 'Kerf (corte)'], ['sep', 'Separación piezas'], ['x', 'X'], ['y', 'Y'], ROT],
    },
    import: {
      label: 'Archivo importado',
      props: [['x', 'X'], ['y', 'Y'], ['w', 'Ancho'], ['h', 'Alto'], ['prop', 'Proporción', { si: 'Mantener proporción', no: 'Ancho y alto libres' }], ['redond', 'Redondear esquinas'], ROT],
    },
    group: { label: 'Grupo', props: [['mode', 'Tipo de grupo', 'mode'], ['x', 'Mover X'], ['y', 'Mover Y'], ['redond', 'Redondear esquinas'], ROT] },
  };
  // Propiedades comunes (contorno y repetición)
  const REP_FIELDS = {
    fila: [['repN', 'Cantidad'], ['repDx', 'Paso X'], ['repDy', 'Paso Y']],
    cuadricula: [['repN', 'Columnas'], ['repM', 'Filas'], ['repDx', 'Paso X'], ['repDy', 'Paso Y']],
    circular: [['repN', 'Cantidad'], ['repCx', 'Centro X'], ['repCy', 'Centro Y'], ['repA', 'Ángulo total °']],
  };
  const NON_EXPR = new Set(['texto', 'top', 'right', 'bottom', 'left', 'mode', 'rep', 'uniones', 'tapa', 'medidas', 'agarre', 'cajon', 'grabadoEn', 'grabadoTexto', 'grabadoLogo', 'prop', 'asset', 'dedoModo', 'asa', 'asaTexto', 'frente', 'fuente', 'grabadoFuente', 'asaFuente', 'pared', 'colgar', 'cierre', 'baseDisco', 'forma', 'cFI', 'cFD', 'cAI', 'cAD', 'baseDedos', 'cubierta', 'cubiertaCaras', 'cubiertaLargas', 'tapaCub', 'refuerzo', 'curva', 'trazo']);
  const NON_LENGTH = new Set(['n', 'profEst', 'nEsq', 'nBaseT', 'nAnillos', 'rot', 'repN', 'repM', 'repA', 'divX', 'divZ', 'nCaj', 'nAncho', 'nProf', 'nAlto', 'nTab', 'nH', 'nV', 'nAros', 'puentes']);
  const isLengthKey = k => !NON_EXPR.has(k) && !NON_LENGTH.has(k);
  const canOffset = s => !TYPES[s.type].open && !TYPES[s.type].noOffset;
  // Nombre sugerido al convertir una propiedad en parámetro
  const PROMOTE_NAMES = {
    w: 'ancho', h: 'alto', d: 'diametro', r: 'radio', n: 'lados', t: 'grosor', dedo: 'dedo', kerf: 'kerf', tam: 'tam_texto',
    rot: 'giro', x: 'pos_x', y: 'pos_y', x2: 'fin_x', y2: 'fin_y', largo: 'largo_corte', puente: 'puente', paso: 'paso_bisagra',
    ancho: 'ancho', profundo: 'profundo', alto: 'alto', sep: 'sep', borde: 'borde_tapa', holgura: 'holgura', holguraC: 'holgura_cajon', nCaj: 'cajones', nTab: 'tablillas', sepTab: 'sep_tablillas', radio: 'radio_fondo', asaAlto: 'alto_asa', asaArco: 'curva_asa', asaAncho: 'ancho_asa', marco: 'marco', nAncho: 'dedos_ancho', nH: 'dedos_horizontal', nV: 'dedos_vertical', nProf: 'dedos_profundo', nAlto: 'dedos_alto', grabadoTam: 'tam_grabado', logoTam: 'ancho_logo', divX: 'comp_ancho', divZ: 'comp_profundo', divH: 'alto_div',
    nEsq: 'dedos_esquina', nBaseT: 'pestanas_base', nAnillos: 'anillos', bandaAnillo: 'ancho_anillo',
    redond: 'redondeo', profEst: 'profundidad_puntas', prof: 'largo_abajo', anchoArr: 'ancho_arriba', largoArr: 'largo_arriba', dArr: 'diam_arriba',
    off: 'contorno', repN: 'cantidad', repM: 'filas', repDx: 'paso_x', repDy: 'paso_y', repCx: 'centro_x', repCy: 'centro_y', repA: 'angulo',
  };

  /* ================= Estado ================= */
  let doc = null;
  let vars = {};
  let paramErrors = {};
  let sel = new Set();
  let tool = 'select';
  const view = { x: -20, y: -20, s: 3 }; // s = píxeles por mm
  let snap = true;
  let drag = null;
  let spaceDown = false;
  let lastPointer = { x: 0, y: 0 };
  let evalCache = new Map();  // id de objeto principal → resultado
  let worldCache = new Map(); // id de cualquier objeto (también hijos) → piezas en coordenadas del lienzo

  const uid = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  // sheet siempre en mm; grid en unidades del documento
  const newDoc = (units = 'mm') => ({ app: 'creaciones-evergreen', version: 2, name: 'Mi diseño', units, params: [], shapes: [], assets: {}, measures: [], sheet: { w: BEDS[0].w, h: BEDS[0].h }, grid: units === 'in' ? 0.125 : 1 });

  /* ----- Árbol de objetos (los grupos tienen hijos) ----- */
  function* walk(list = doc.shapes, parent = null) {
    for (const s of list) {
      yield [s, parent];
      if (s.children) yield* walk(s.children, s);
    }
  }
  const allShapes = () => [...walk()].map(([s]) => s);
  const byId = id => { for (const [s] of walk()) if (s.id === id) return s; return null; };
  const parentOf = id => { for (const [s, p] of walk()) if (s.id === id) return p; return null; };
  const listOf = id => { const p = parentOf(id); return p ? p.children : doc.shapes; };
  function topOf(id) {
    let s = byId(id), p;
    while (s && (p = parentOf(s.id))) s = p;
    return s;
  }

  /* ================= Historial ================= */
  const undoStack = [];
  let redoStack = [];
  let savedState = '';

  function checkpoint() {
    const cur = JSON.stringify(doc);
    if (cur !== savedState) {
      undoStack.push(savedState);
      if (undoStack.length > 200) undoStack.shift();
      savedState = cur;
      redoStack = [];
      persist();
    }
    updateButtons();
  }
  function undo() {
    checkpoint();
    if (!undoStack.length) return;
    redoStack.push(savedState);
    savedState = undoStack.pop();
    doc = JSON.parse(savedState);
    afterHistory();
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(savedState);
    savedState = redoStack.pop();
    doc = JSON.parse(savedState);
    afterHistory();
  }
  function afterHistory() {
    sel = new Set([...sel].filter(byId));
    persist();
    fullRender();
  }
  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(doc)); } catch (e) { /* sin almacenamiento */ }
  }

  /* ================= Evaluación ================= */
  function evaluateParams() {
    unitMM = UNIT_MM[doc.units] || 1;
    vars = {}; paramErrors = {};
    const done = new Set();
    let progress = true;
    while (progress) {
      progress = false;
      for (const p of doc.params) {
        if (done.has(p)) continue;
        try { vars[p.name] = evalExpr(p.expr, vars); done.add(p); progress = true; } catch (e) { /* reintentar */ }
      }
    }
    for (const p of doc.params) {
      if (!done.has(p)) {
        try { evalExpr(p.expr, vars); } catch (e) { paramErrors[p.name] = e.message; }
      }
    }
  }
  function num(s, k, def = 0) {
    const e = s.p[k];
    if (e === undefined || String(e).trim() === '') return def;
    try { return evalExpr(e, vars); } catch (err) { return NaN; }
  }
  // Longitud en mm (la geometría y el lienzo siempre trabajan en mm)
  function len(s, k, defMM = 0) {
    const e = s.p[k];
    if (e === undefined || String(e).trim() === '') return defMM;
    return num(s, k) * unitMM;
  }

  const wordRe = name => new RegExp(`(^|[^\\w\\u00C0-\\u024F])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w\\u00C0-\\u024F])`, 'g');

  // Parámetros que no son medidas (se usan en lados/rotación/cantidades o su nombre lo indica)
  function dimensionlessParams() {
    const out = new Set(doc.params.filter(p => /lados|cantidad|copias|num|giro|angulo|ángulo|veces|filas|columnas/i.test(p.name)).map(p => p.name));
    for (const s of allShapes()) {
      for (const k of NON_LENGTH) {
        const e = s.p[k];
        if (typeof e !== 'string') continue;
        for (const p of doc.params) if (wordRe(p.name).test(e)) out.add(p.name);
      }
    }
    return out;
  }

  /* ================= Geometría ================= */
  // Pieza = { op, polys: [{ pts: [[x, y]...], closed }], texts: [{ x, y, size, str, rot, anchor? }],
  //          images: [{ href, x, y, w, h, rot }] }, todo en mm.
  const TOL = 0.01; // tolerancia de curvas en mm
  function segs(r, ang) {
    if (!(r > 0)) return 2;
    const step = 2 * Math.acos(Math.max(-1, 1 - Math.min(TOL / r, 1)));
    return Math.max(2, Math.min(720, Math.ceil(ang / step)));
  }
  function arcPts(cx, cy, r, a0, a1) {
    const n = segs(r, Math.abs(a1 - a0)), out = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * i / n;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return out;
  }
  function roundRect(x, y, w, h, r) {
    if (r <= 0) return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    const PI = Math.PI;
    return [
      ...arcPts(x + w - r, y + r, r, -PI / 2, 0), ...arcPts(x + w - r, y + h - r, r, 0, PI / 2),
      ...arcPts(x + r, y + h - r, r, PI / 2, PI), ...arcPts(x + r, y + r, r, PI, 1.5 * PI),
    ];
  }

  function cleanPolygon(pts) {
    const eps = 1e-7;
    let out = pts.filter((p, i) => {
      const q = pts[(i + 1) % pts.length];
      return Math.abs(p[0] - q[0]) > eps || Math.abs(p[1] - q[1]) > eps;
    });
    let changed = true;
    while (changed && out.length > 3) {
      changed = false;
      for (let i = 0; i < out.length; i++) {
        const a = out[(i - 1 + out.length) % out.length], b = out[i], c = out[(i + 1) % out.length];
        const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
        if (Math.abs(cross) < eps) { out.splice(i, 1); changed = true; break; }
      }
    }
    return out;
  }

  // Panel rectangular con uniones de dedos. Borde: plano | dedos | ranuras.
  // counts (opcional): número de segmentos por borde [arriba, derecha, abajo, izquierda] cuando se elige "por cantidad"
  function panelPoints(W, H, t, fw, modes, kerf, counts) {
    const L = [W, H, W, H];
    const edges = L.map((ln, k) => {
      let n = counts && counts[k] ? counts[k] : fw > 0 ? Math.floor(ln / fw) : 1;
      if (!(n >= 1)) n = 1;
      if (n > 999) n = 999;
      if (n % 2 === 0) n--;
      const o = [];
      for (let i = 0; i < n; i++) {
        const m = modes[k];
        o.push(m === 'dedos' ? (i % 2 ? t : 0) : m === 'ranuras' ? (i % 2 ? 0 : t) : 0);
      }
      return { n, s: ln / n, o };
    });
    const at = (k, u, o) => k === 0 ? [u, o] : k === 1 ? [W - o, u] : k === 2 ? [W - u, H - o] : [o, H - u];
    let pts = [];
    for (let k = 0; k < 4; k++) {
      const e = edges[k], prev = edges[(k + 3) % 4], next = edges[(k + 1) % 4];
      const us = prev.o[prev.n - 1], ue = L[k] - next.o[0];
      for (let i = 0; i < e.n; i++) {
        const a = Math.max(i * e.s, us), b = Math.min((i + 1) * e.s, ue);
        if (b < a) continue;
        pts.push(at(k, a, e.o[i]), at(k, b, e.o[i]));
      }
    }
    return kerfOffset(cleanPolygon(pts), (kerf || 0) / 2);
  }

  // Compensación de kerf: desplaza cada borde hacia afuera k2 (polígono ortogonal, sentido horario en pantalla)
  function kerfOffset(pts, k2) {
    if (!k2) return pts;
    const N = pts.length;
    const nrm = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [dy / l, -dx / l]; };
    return pts.map((b, i) => {
      const a = pts[(i - 1 + N) % N], c = pts[(i + 1) % N];
      const n1 = nrm(a, b), n2 = nrm(b, c);
      return [b[0] + k2 * (n1[0] + n2[0]), b[1] + k2 * (n1[1] + n2[1])];
    });
  }

  // División interna: largo L, alto hd. Ranuras de media altura arriba o abajo (para cruzarse con otras)
  // y pestañas abajo que entran en la base. Rangos [a, b] medidos a lo largo de la pieza.
  function dividerPoints(L, hd, t, topSlots, bottomSlots, tabs, kerf) {
    const half = hd / 2, pts = [[0, 0]];
    for (const [a, b] of [...topSlots].sort((p, q) => p[0] - q[0])) pts.push([a, 0], [a, half], [b, half], [b, 0]);
    pts.push([L, 0], [L, hd]);
    const bottom = [...bottomSlots.map(r => [...r, 'slot']), ...tabs.map(r => [...r, 'tab'])].sort((p, q) => q[0] - p[0]);
    for (const [a, b, kind] of bottom) {
      const y = kind === 'slot' ? half : hd + t;
      pts.push([b, hd], [b, y], [a, y], [a, hd]);
    }
    pts.push([0, hd]);
    return kerfOffset(cleanPolygon(pts), (kerf || 0) / 2);
  }

  // Bisagra viva: líneas de corte alternadas que dejan "puentes" de material.
  function hingeLines(x, y, w, h, L, b, s) {
    const lines = [];
    if (!(L > 0) || !(s > 0) || !(b >= 0) || w < 0 || h <= 0) return lines;
    const cols = Math.min(600, Math.floor(w / s) + 1);
    const x0 = x + (w - (cols - 1) * s) / 2;
    const period = L + b;
    for (let i = 0; i < cols; i++) {
      const cx = x0 + i * s;
      let start = y + b - (i % 2 ? period / 2 : 0);
      for (let guard = 0; start < y + h && guard < 2000; guard++, start += period) {
        const a = Math.max(start, y), e = Math.min(start + L, y + h);
        if (e - a > 0.3) lines.push({ closed: false, pts: [[cx, a], [cx, e]] });
      }
    }
    return lines;
  }

  /* ----- Caja paramétrica ----- */
  // Dedos "por cantidad": N dedos en un borde = 2N − 1 segmentos (dedo, hueco, dedo…), igual en las dos piezas de la unión
  const FINGER_KEYS = { W: 'nAncho', D: 'nProf', H: 'nAlto' };
  function fingerSegs(s, du, dv) {
    if (s.p.dedoModo !== 'cantidad') return null;
    const seg = d => 2 * Math.max(1, Math.min(200, Math.round(num(s, FINGER_KEYS[d], 3)) || 1)) - 1;
    return [seg(du), seg(dv), seg(du), seg(dv)];
  }

  // Devuelve las piezas de la caja (en mm, cada una con su origen arriba a la izquierda) y cómo se arman en 3D.

  // Caja libro: una plancha (tapa + banda de bisagra viva + base) con ranuras; las 4 paredes se paran en las ranuras de la base y se traban entre sí.
  // W = ancho de la base (y de la tapa), D = fondo, H = alto de las paredes (sin las pestañas).
  function libroModel(s, c) {
    const { t, fw, sep, kerf, k, W, D, H, forView } = c;
    if (!CL) return null;
    const mg = s.p.margen && String(s.p.margen).trim() ? len(s, 'margen') : 1.5 * t;      // de la orilla de la placa a la pared
    const ear = Math.max(2 * t, H * 0.45);                                                   // orejas de las paredes largas hacia la bisagra
    const bw = s.p.bvAncho && String(s.p.bvAncho).trim() ? len(s, 'bvAncho') : H + 2 * t + ear;
    const bL = s.p.bvLargo && String(s.p.bvLargo).trim() ? len(s, 'bvLargo') : 40;
    const bB = s.p.bvPuente && String(s.p.bvPuente).trim() ? len(s, 'bvPuente') : 8;
    const bS = s.p.bvPaso && String(s.p.bvPaso).trim() ? len(s, 'bvPaso') : 3.2;
    const Sx = W - 2 * mg - 2 * t, Sz = D - 2 * mg - 2 * t;
    if (![mg, ear, bw, bL, bB, bS, Sx, Sz].every(Number.isFinite) || mg < 0 || bw < 2 * t || bL <= 0 || bB < 0 || bS <= 0 || Sx < 3 * t || Sz < 3 * t || H < 4 * t) return null;
    const etw = Math.min(15, H / 3), r = Math.min(10, H / 4), pr = Math.min(8, D / 8, W / 8);
    const nX = Math.max(1, Math.floor(Sx / (2 * fw))), nZ = Math.max(1, Math.floor(Sz / (2 * fw)));
    const pX = Sx / nX, pZ = Sz / nZ, twX = Math.min(fw, pX * 0.6), twZ = Math.min(fw, pZ * 0.6);
    const arc = (cx, cy, rr, a0, a1, n = 8) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [cx + rr * Math.cos(a), cy + rr * Math.sin(a)]; });
    const roundRect = (x0, y0, w, h, rr) => cleanPolygon([...arc(x0 + w - rr, y0 + rr, rr, -Math.PI / 2, 0), ...arc(x0 + w - rr, y0 + h - rr, rr, 0, Math.PI / 2), ...arc(x0 + rr, y0 + h - rr, rr, Math.PI / 2, Math.PI), ...arc(x0 + rr, y0 + rr, rr, Math.PI, 1.5 * Math.PI)]);
    const x0 = W + bw;
    const slotRect = (xa, za, xb, zb) => [[xa + k, za + k], [xb - k, za + k], [xb - k, zb - k], [xa + k, zb - k]];
    const baseSlots = [];
    for (const xe of [mg, W - mg - t]) for (let i = 0; i < nZ; i++) { const cz = mg + t + (i + 0.5) * pZ; baseSlots.push(slotRect(xe, cz - twZ / 2, xe + t, cz + twZ / 2)); }
    for (const ze of [mg, D - mg - t]) for (let i = 0; i < nX; i++) { const cx = mg + t + (i + 0.5) * pX; baseSlots.push(slotRect(cx - twX / 2, ze, cx + twX / 2, ze + t)); }
    const shift = (pl, dx) => pl.map(([x, y]) => [x + dx, y]);
    // Placa: tapa | banda de bisagra | base
    const hm = Math.min(2, D / 8);                                                           // la bisagra va de esquina a esquina
    // Cortes de la bisagra: ranuras angostas con puntas (hexágonos alargados, ~0.45 de grosor de ancho), en columnas alternadas.
    // Son huecos reales (no líneas), así la banda se dobla de verdad.
    const sw = Math.max(0.8, 0.45 * t);
    const slit = (cx, a, e) => { const hw = Math.max(0.15, (sw - 2 * k) / 2) , tip = hw * 0.45, m2 = (a + e) / 2; return [[cx - tip, a], [cx + tip, a], [cx + hw, m2], [cx + tip, e], [cx - tip, e], [cx - hw, m2]]; };
    const slits = x => hingeLines(x, hm, bw, D - 2 * hm, bL, bB, bS).filter(l => l.pts[1][1] - l.pts[0][1] > 4).map(l => slit(l.pts[0][0], l.pts[0][1], l.pts[1][1]));
    const lines = [];
    const plate = { name: 'Placa (tapa + bisagra + base)', w: 2 * W + bw, h: D, place: 'plate', only2d: true, holes: [...baseSlots.map(sl => shift(sl, x0)), ...slits(W)], pts: roundRect(-k, -k, 2 * W + bw + 2 * k, D + 2 * k, pr + k), lines };
    // Paredes de los extremos (largo = fondo): pestañas abajo, y puntas arriba que entran en las ranuras de las paredes largas
    const Le = D - 2 * mg;
    const endPts = [[0, 0], [Le, 0], [Le, etw], [Le - t, etw], [Le - t, H]];
    for (let i = nZ - 1; i >= 0; i--) { const cu = t + (i + 0.5) * pZ; endPts.push([cu + twZ / 2, H], [cu + twZ / 2, H + t], [cu - twZ / 2, H + t], [cu - twZ / 2, H]); }
    endPts.push([t, H], [t, etw], [0, etw]);
    // Paredes largas: oreja redondeada hacia la bisagra, ranuras abiertas arriba para las paredes de los extremos
    const Lw = ear + W - mg + t;
    const sl = [[ear + mg, ear + mg + t], [ear + W - mg - t, ear + W - mg]];
    const longPts = [[r, 0]];
    for (const [a, b] of sl) longPts.push([a, 0], [a, etw], [b, etw], [b, 0]);
    longPts.push([Lw, 0], [Lw, H]);
    for (let i = nX - 1; i >= 0; i--) { const cu = ear + mg + t + (i + 0.5) * pX; longPts.push([cu + twX / 2, H], [cu + twX / 2, H + t], [cu - twX / 2, H + t], [cu - twX / 2, H]); }
    longPts.push(...arc(r, H - r, r, Math.PI / 2, Math.PI), ...arc(r, r, r, Math.PI, 1.5 * Math.PI));
    const kc = pts => kerfOffset(cleanPolygon(pts), k);
    const Y = t + H, up = [0, -1, 0];
    const wall = (name, w, pts, place, axes) => ({ name, w, h: H + t, place, holes: [], pts: kc(pts), axes });
    const endAx = x => ({ eu: [0, 0, 1], ev: up, ew: [1, 0, 0], o: [x, Y, mg], out: [x < W / 2 ? -1 : 1, 0, 0] });
    const lonAx = (z, dir) => ({ eu: [1, 0, 0], ev: up, ew: [0, 0, -1], o: [-ear, Y, z], out: [0, 0, dir] });
    const endA = wall('Pared lado bisagra', Le, endPts, 'left', endAx(mg));
    const endB = wall('Pared lado opuesto', Le, endPts, 'right', endAx(W - mg - t));
    const lonF = wall('Pared del frente', Lw, longPts, 'front', lonAx(mg + t, -1));
    const lonK = wall('Pared de atrás', Lw, longPts, 'back', lonAx(D - mg, 1));
    const flatAx = y => ({ eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [0, y, 0], out: [0, y ? 1 : -1, 0] });
    const baseP = { name: 'Base', w: W, h: D, place: 'bottom', holes: baseSlots, pts: roundRect(-k, -k, W + 2 * k, D + 2 * k, pr + k), axes: flatAx(0) };
    const lidP = { name: 'Tapa', w: W, h: D, place: 'top', holes: [], pts: roundRect(-k, -k, W + 2 * k, D + 2 * k, pr + k), axes: flatAx(Y) };
    // Para la vista 3D: la banda de bisagra (con sus cortes) queda entre la base y la tapa cuando la caja se abre plana
    const bandP = { name: 'Banda de bisagra', w: bw, h: D, place: 'bottom', band: true, holes: slits(0), pts: [[0, 0], [bw, 0], [bw, D], [0, D]], axes: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [-bw, 0, 0], out: [0, -1, 0] } };
    const panels = [baseP, lidP, bandP, plate, endA, endB, lonF, lonK];
    // Plano de corte como el original: la placa al centro, paredes largas arriba y abajo, paredes de los extremos (de pie) a los lados
    const a = H + t, neg = v => v.map(c => -c);
    // la pieza girada 90° en el plano lleva sus propios ejes 3D, así al desagruparla se arma igual en su lugar
    const spin = q => ({ ...q, w: a, h: Le, pts: q.pts.map(([x, y]) => [a - y, x]), holes: [],
      axes: { eu: neg(q.axes.ev), ev: q.axes.eu, ew: q.axes.ew, o: q.axes.o.map((c, i) => c + a * q.axes.ev[i]), out: q.axes.out } });
    // la placa entera, abierta y plana (tapa a la izquierda, bisagra, base): así se ve armada si se desagrupa
    plate.axes = { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [-(W + bw), 0, 0], out: [0, -1, 0] };
    const eA2 = spin(endA), eB2 = spin(endB);
    const PWd = 2 * W + bw, pos = new Map([[lonF, [a + sep, 0]], [plate, [a + sep, a + sep]], [lonK, [a + sep, a + sep + D + sep]], [eA2, [0, a + sep]], [eB2, [a + sep + PWd + sep, a + sep]]]);
    return { W, D, H: H + 2 * t, t, fingers: true, lid: true, slide: false, hinge: true, hingePivot: [0, (Y + t) / 2, 0], hingeShift: bw, hingeAxis: 'z', hingeMax: 180, sep, panels, dividers: [], layout: [[lonF], [eA2, plate, eB2], [lonK]], wall: false, libro: true, libroPos: pos, inner: [Sx, Sz, H] };
  }

  function boxModel(s, forView = false) {
    const t = len(s, 't', 3), fw = len(s, 'dedo', 10), sep = len(s, 'sep', 5);
    const kerf = forView ? 0 : len(s, 'kerf', 0), k = kerf / 2;
    let W = len(s, 'ancho', 100), D = len(s, 'profundo', 80), H = len(s, 'alto', 60);
    const wall = s.p.pared === 'si'; // bandeja de pared: abierta al frente, sin tapa ni cajón
    const lidMode = wall ? 'no' : (s.p.tapa || 'si'), lid = lidMode === 'si', slide = lidMode === 'deslizante', hinge = lidMode === 'bisagra', backTab = lidMode === 'pivoteLengua', pivote = lidMode === 'pivote' || backTab, vivo = lidMode === 'vivo';
    const fingers = (s.p.uniones || 'dedos') === 'dedos';
    if (s.p.cajon === 'si' && !wall) return drawerModel(s, { t, fw, sep, kerf, W, D, H, fingers });
    // Tapa deslizante: ranura de alto (grosor + holgura) a "borde" del canto superior de los lados
    const mTop = s.p.borde && String(s.p.borde).trim() ? len(s, 'borde') : Math.max(1.5 * t, 3);
    const slotH = t + (s.p.holgura && String(s.p.holgura).trim() ? len(s, 'holgura') : 0.15);
    if (s.p.medidas === 'interiores') { W += 2 * t; D += 2 * t; H += lid ? 2 * t : slide ? t + mTop + slotH : t; }
    if (![t, fw, sep, kerf, W, D, H, mTop, slotH].every(Number.isFinite) || t <= 0 || W <= 2 * t || D <= 3 * t || H <= 2 * t) return null;
    if (lidMode === 'libro' && !wall) return libroModel(s, { t, fw, sep, kerf, k, W, D, H, forView });
    const lidBottom = H - mTop - slotH; // altura (Y) donde se apoya la tapa deslizante
    if (slide && (mTop < 0 || lidBottom <= 3 * t)) return null;
    const innerTop = lid ? H - t : slide ? lidBottom : H;
    const rect = (w, h) => [[-k, -k], [w + k, -k], [w + k, h + k], [-k, h + k]];
    const panels = [];
    const add = (name, w, h, place, pts, extra) => panels.push({ name, w, h, place, holes: [], pts, ...extra });
    if (fingers) {
      const T = lid ? 'ranuras' : 'plano';
      const Hf = slide ? lidBottom : H;
      add('Frente', W, Hf, 'front', panelPoints(W, Hf, t, fw, [T, 'dedos', 'ranuras', 'dedos'], kerf, fingerSegs(s, 'W', 'H')));
      add('Atrás', W, H, 'back', panelPoints(W, H, t, fw, [T, 'dedos', 'ranuras', 'dedos'], kerf, fingerSegs(s, 'W', 'H')));
      const side = slide ? slideSidePoints(D, H, t, fw, Hf, mTop, slotH, D - 2 * t, kerf, fingerSegs(s, 'D', 'H')) : panelPoints(D, H, t, fw, [T, 'ranuras', 'ranuras', 'ranuras'], kerf, fingerSegs(s, 'D', 'H'));
      add('Lado izquierdo', D, H, 'left', side);
      add('Lado derecho', D, H, 'right', side);
      add('Base', W, D, 'bottom', panelPoints(W, D, t, fw, ['dedos', 'dedos', 'dedos', 'dedos'], kerf, fingerSegs(s, 'W', 'D')));
      if (lid) add('Tapa', W, D, 'top', panelPoints(W, D, t, fw, ['dedos', 'dedos', 'dedos', 'dedos'], kerf, fingerSegs(s, 'W', 'D')));
    } else {
      // Sin dedos: la base y la tapa cubren todo; frente y atrás van entre ellas; los lados, entre frente y atrás.
      const hIn = H - t - (lid ? t : 0), hFront = slide ? lidBottom - t : hIn;
      add('Frente', W, hFront, 'front', rect(W, hFront));
      add('Atrás', W, hIn, 'back', rect(W, hIn));
      const L = D - 2 * t;
      // Ranura abierta por el frente del lado (que empieza en Z = grosor), hasta 2 grosores antes del fondo
      const side = slide ? kerfOffset([[0, 0], [L, 0], [L, hIn], [0, hIn], [0, mTop + slotH], [L - t, mTop + slotH], [L - t, mTop], [0, mTop]], k) : rect(L, hIn);
      add('Lado izquierdo', L, hIn, 'left', side);
      add('Lado derecho', L, hIn, 'right', side);
      add('Base', W, D, 'bottom', rect(W, D));
      if (lid) add('Tapa', W, D, 'top', rect(W, D));
    }
    if (slide) {
      // La tapa atraviesa las ranuras de ambos lados (queda al ras por fuera) y llega hasta 2 grosores del fondo
      const Ll = D - 2 * t;
      const lidPanel = {
        name: 'Tapa deslizante', w: W, h: Ll, place: 'top', holes: [], pts: rect(W, Ll),
        axes: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [0, lidBottom + (slotH - t) / 2, 0], out: [0, 0, -1] },
      };
      if ((s.p.agarre || 'si') === 'si') {
        const r = Math.min(9, W / 8, Ll / 6) - k, cy = Math.min(9, W / 8, Ll / 6) + 4;
        if (r > 1) lidPanel.holes.push(Array.from({ length: 48 }, (_, i) => [W / 2 + r * Math.cos(i * Math.PI / 24), cy + r * Math.sin(i * Math.PI / 24)]));
      }
      panels.push(lidPanel);
    }
    // Una sola plancha: la tapa, una banda de bisagra viva y la base forman UNA pieza (se corta de corrido); las paredes llevan dedos
    let platePanel = null;
    if (vivo) {
      if (!fingers || !CL) return null;
      const bw = s.p.bvAncho && String(s.p.bvAncho).trim() ? len(s, 'bvAncho') : H + 2 * t;
      const bL = s.p.bvLargo && String(s.p.bvLargo).trim() ? len(s, 'bvLargo') : 15;
      const bB = s.p.bvPuente && String(s.p.bvPuente).trim() ? len(s, 'bvPuente') : 3;
      const bS = s.p.bvPaso && String(s.p.bvPaso).trim() ? len(s, 'bvPaso') : 2;
      if (![bw, bL, bB, bS].every(Number.isFinite) || bw < 2 * t || bL <= 0 || bB < 0 || bS <= 0) return null;
      const basePts = panelPoints(W, D, t, fw, ['dedos', 'dedos', 'dedos', 'plano'], 0, fingerSegs(s, 'W', 'D'));
      const x0 = W + bw;
      const ov = 0.02;
      const parts = [
        [[0, 0], [W + ov, 0], [W + ov, D], [0, D]],
        [[W - ov, 0], [x0 + ov, 0], [x0 + ov, D], [W - ov, D]],
        basePts.map(([x, y]) => [x + x0, y]),
      ];
      const un = fromC(clip(CL.ClipType.ctUnion, toC(parts.map(pts => ({ closed: true, pts })))));
      if (!un.length) return null;
      const outline = growPoly(un.reduce((p, q) => polyArea(q.pts) > polyArea(p.pts) ? q : p).pts, k);
      const lines = hingeLines(W, 0, bw, D, bL, bB, bS).map(l => l.pts);
      platePanel = { name: 'Placa (tapa + bisagra + base)', w: x0 + W, h: D, place: 'plate', only2d: true, holes: [], pts: outline, lines };
      // Para la vista 3D: la base y la tapa por separado (la tapa gira sobre el borde izquierdo, donde está la bisagra)
      const bp = panels.find(q => q.place === 'bottom');
      if (bp) bp.pts = kerfOffset(cleanPolygon(basePts), k);
      panels.push({ name: 'Tapa', w: W, h: D, place: 'top', holes: [], pts: rect(W, D), axes: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [0, H, 0], out: [0, 1, 0] } });
      panels.push(platePanel);
      // La pared del lado de la bisagra va pegada sobre la base: su borde de abajo es liso
      const lp = panels.find(q => q.place === 'left');
      if (lp) lp.pts = panelPoints(D, H, t, fw, ['plano', 'ranuras', 'plano', 'ranuras'], kerf, fingerSegs(s, 'D', 'H'));
      // Hueco en el frente para meter el dedo y abrir la caja
      const fw2 = Math.max(20, Math.min(60, W * 0.22)), fd = Math.max(6, Math.min(14, H * 0.18));
      const fr = panels.find(q => q.place === 'front');
      if (fr) {
        const r = fromC(clip(CL.ClipType.ctDifference, toC([{ closed: true, pts: fr.pts }]), toC([{ closed: true, pts: [[W / 2 - fw2 / 2 + k, -k - 2], [W / 2 + fw2 / 2 - k, -k - 2], [W / 2 + fw2 / 2 - k, fd - k], [W / 2 - fw2 / 2 + k, fd - k]] }])));
        if (r.length) fr.pts = r.reduce((p, q) => polyArea(q.pts) > polyArea(p.pts) ? q : p).pts;
      }
    }
    // Tapa con lengüeta: la tapa va por dentro de las paredes y su lengüeta entra en una muesca de la pared de atrás;
    // la cubierta aparte (más grande) se pega encima y descansa sobre el borde de las paredes.
    let hingeCover = null, pivotAxis = null, pivotHole = null, hingeMaxDeg = 110;
    const layoutExtra = [];
    if (pivote) {
      // Bisagra de espigas: la tapa lleva una lengüeta a cada lado que gira en un agujero redondo de la pared. Todo es plano y sin pegar.
      if (!fingers) return null;
      const gap = s.p.holgura && String(s.p.holgura).trim() ? len(s, 'holgura') : 0.3;
      const innerW = W - 2 * t - 2 * gap, innerD = D - 2 * t - 2 * gap;
      const tw = s.p.lengua && String(s.p.lengua).trim() ? len(s, 'lengua') : Math.max(8, 3 * t);   // ancho de la lengüeta (a lo largo de la tapa)
      const back = 3;                                                       // margen entre la lengüeta y el borde de atrás de la tapa
      const dh = Math.hypot(t, tw) + 0.5;                                   // el agujero debe dejar girar la lengüeta (diagonal de su sección)
      const vh = dh / 2 + 2;                                                 // el centro del agujero queda 2 mm de material debajo del borde de arriba
      const sink = vh - t / 2;                                              // la tapa baja hasta que su mitad quede a la altura del agujero
      // Con cubierta en los lados, la lengüeta atraviesa también la cubierta (que lleva su agujero) y se ve por fuera
      const coverSide = s.p.cubierta === 'si' && (s.p.cubiertaCaras || 'todas') !== 'frente';
      const cvS = coverSide ? (s.p.grosorCub && String(s.p.grosorCub).trim() ? len(s, 'grosorCub') : t) : 0;
      if (!Number.isFinite(cvS) || cvS < 0) return null;
      const tabOut = gap + t + cvS - 0.2;                                   // la lengüeta llega casi al borde de afuera (de la pared o de la cubierta)
      const zh = D - t - gap - back - tw / 2;
      if (![gap, innerW, innerD, tw, dh].every(Number.isFinite) || gap < 0 || tw < 3 || innerW <= 4 * t || innerD <= tw + back + 4 * t || H < sink + t + 2 * t) return null;
      const circle = (cx, cy, r) => Array.from({ length: 28 }, (_, i) => [cx + r * Math.cos(i * Math.PI / 14), cy + r * Math.sin(i * Math.PI / 14)]);
      for (const place of ['left', 'right']) {
        const p = panels.find(q => q.place === place);
        if (p) p.holes.push(circle(zh, vh, dh / 2 - k));
      }
      const cutTop = (panel, x0, x1, depth) => {
        if (!CL || !panel) return;
        const r = fromC(clip(CL.ClipType.ctDifference, toC([{ closed: true, pts: panel.pts }]), toC([{ closed: true, pts: [[x0 + k, -k - 2], [x1 - k, -k - 2], [x1 - k, depth - k], [x0 + k, depth - k]] }])));
        if (r.length) panel.pts = r.reduce((p, q) => polyArea(q.pts) > polyArea(p.pts) ? q : p).pts;
      };
      const fingerW = Math.max(20, Math.min(60, W * 0.22)), fingerD = Math.max(6, Math.min(14, H * 0.18), sink + 4);
      if (!backTab) cutTop(panels.find(q => q.place === 'front'), W / 2 - fingerW / 2, W / 2 + fingerW / 2, fingerD);
      // Tapa con las dos lengüetas laterales (x desplazado para que el borde izquierdo de la pieza sea 0)
      const zt0 = innerD - back - tw, zt1 = innerD - back;
      const X = tabOut;
      // Lengüeta al FRENTE (solo en el modo con lengüeta): sale por una muesca de la pared de adelante y sirve de agarradera para levantar la tapa
      let tabF = 0, tabLf = 0;
      if (backTab) {
        tabF = Math.max(10, Math.min(40, innerW * 0.18));
        tabLf = gap + t + 8;                                                // sobresale 8 mm por fuera del frente
        cutTop(panels.find(q => q.place === 'front'), W / 2 - tabF / 2 - gap, W / 2 + tabF / 2 + gap, sink + t + gap + 1);
      }
      const cxl = X + innerW / 2;
      const outline = [[X, 0]];
      if (backTab) outline.push([cxl - tabF / 2, 0], [cxl - tabF / 2, -tabLf], [cxl + tabF / 2, -tabLf], [cxl + tabF / 2, 0]);
      outline.push([X + innerW, 0], [X + innerW, zt0], [2 * X + innerW, zt0], [2 * X + innerW, zt1], [X + innerW, zt1], [X + innerW, innerD],
        [X, innerD], [X, zt1], [0, zt1], [0, zt0], [X, zt0]);
      const lp = kerfOffset(cleanPolygon(outline.map(([px, py]) => [px, py + tabLf])), k);
      panels.push({ name: 'Tapa', w: innerW + 2 * X, h: innerD + tabLf, place: 'top', holes: [], pts: lp,
        axes: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [t + gap - X, H - sink - t, t + gap - tabLf], out: [0, 1, 0] } });
      pivotAxis = [0, H - vh, zh];
      if (coverSide) pivotHole = { zh, vh, r: dh / 2 - k };
      // Apoyo de la tapa (repisa): marco en U que se pega por dentro de las paredes, justo debajo de la tapa. Termina en las espigas
      // (sin banda de atrás) para que la parte de atrás de la tapa pueda bajar al abrir.
      {
        const rw = W - 2 * t - 0.2, rl = zh - 1 - (t + 0.1), ledge = Math.max(3, Math.min(8, rw / 6));
        if (rw > 4 * ledge && rl > 2 * ledge + 4) {
          const U = kerfOffset(cleanPolygon([[0, 0], [rw, 0], [rw, rl], [rw - ledge, rl], [rw - ledge, ledge], [ledge, ledge], [ledge, rl], [0, rl]]), k);
          const ledgePanel = { name: 'Apoyo de la tapa', w: rw, h: rl, place: 'bottom', holes: [], pts: U,
            axes: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [t + 0.1, H - sink - 2 * t, t + 0.1], out: [0, -1, 0] } };
          panels.push(ledgePanel);
          layoutExtra.push(ledgePanel);
        }
      }
      // Con «Cubierta de otra madera → todas las caras», la tapa también lleva su cubierta: va dentro del hueco, pegada encima de la tapa, y gira con ella
      if (s.p.cubierta === 'si' && (s.p.cubiertaCaras || 'todas') === 'todas') {
        const cvT = s.p.grosorCub && String(s.p.grosorCub).trim() ? len(s, 'grosorCub') : t;
        if (Number.isFinite(cvT) && cvT > 0) {
          const cw = innerW - 0.2, cd = innerD - 0.2;
          // Con lengüeta al frente, la cubierta lleva una muesca en el borde de adelante: ahí descansa la lengüeta de la tapa.
          // Ancho = lengüeta + holgura por lado; fondo = lo que mide la lengüeta (sin pasar de una quinta parte de la cubierta)
          let coverPts = rect(cw, cd);
          if (backTab && tabF > 0) {
            const nw = tabF + 2 * gap + 1, nd = Math.min(tabLf, cd / 5);
            const nx0 = cw / 2 - nw / 2 + k, nx1 = cw / 2 + nw / 2 - k;
            coverPts = cleanPolygon([[-k, -k], [nx0, -k], [nx0, nd - k], [nx1, nd - k], [nx1, -k], [cw + k, -k], [cw + k, cd + k], [-k, cd + k]]);
          }
          const topCover = { name: 'Cubierta Tapa', w: cw, h: cd, place: 'top', holes: [], pts: coverPts, th: cvT, color: 0xa9743f,
            axes: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [t + gap + 0.1, H - sink, t + gap + 0.1], out: [0, 1, 0] } };
          panels.push(topCover);
          layoutExtra.push(topCover);
        }
      }
    }
    if (hinge) {
      // La pieza grande de arriba (Tapa) lleva una lengüeta que sobresale por el borde de atrás y pasa por una ranura de un
      // soporte pegado por fuera de la pared de atrás; así gira como bisagra. Encima se pega la cubierta aparte, con su muesca.
      const c = s.p.holgura && String(s.p.holgura).trim() ? len(s, 'holgura') : 0.3;
      const tabW = s.p.lengua && String(s.p.lengua).trim() ? len(s, 'lengua') : Math.max(10, Math.min(40, W * 0.18));
      const tc = s.p.tapaCub === 'no' ? 0 : (s.p.grosorTapaCub && String(s.p.grosorTapaCub).trim() ? len(s, 'grosorTapaCub') : t);
      if (![c, tabW, tc].every(Number.isFinite) || c < 0 || tc < 0 || tabW < 3 || tabW > W - 4 * t || H < 3 * t) return null;
      const tabL = t + 1 + c;                         // atraviesa el soporte (grosor t) y sobresale 1 mm
      const slotH = 2 * t + 2 * c, bridge = 4;        // la ranura deja bajar la lengüeta al abrir; 4 mm de material arriba
      const hw = tabW + 2 * c + 16, hh = slotH + bridge + 6;
      const cut = (panel, x0, x1, depth) => {
        if (!CL || !panel) return;
        const r = fromC(clip(CL.ClipType.ctDifference, toC([{ closed: true, pts: panel.pts }]), toC([{ closed: true, pts: [[x0 + k, -k - 2], [x1 - k, -k - 2], [x1 - k, depth - k], [x0 + k, depth - k]] }])));
        if (r.length) panel.pts = r.reduce((p, q) => polyArea(q.pts) > polyArea(p.pts) ? q : p).pts;
      };
      // Hueco en el frente para levantar la tapa con el dedo
      const fingerW = Math.max(20, Math.min(60, W * 0.22)), fingerD = Math.max(6, Math.min(14, H * 0.18));
      cut(panels.find(q => q.place === 'front'), W / 2 - fingerW / 2, W / 2 + fingerW / 2, fingerD);
      // Tapa: del tamaño exterior de la caja, apoyada sobre las paredes, con la lengüeta saliendo por atrás
      const lidPts = kerfOffset(cleanPolygon([[0, 0], [W, 0], [W, D], [(W + tabW) / 2, D], [(W + tabW) / 2, D + tabL], [(W - tabW) / 2, D + tabL], [(W - tabW) / 2, D], [0, D]]), k);
      panels.push({ name: 'Tapa', w: W, h: D + tabL, place: 'top', holes: [], pts: lidPts,
        axes: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [0, H, 0], out: [0, 1, 0] } });
      // Soporte de la bisagra: placa pegada por fuera de la pared de atrás, con la ranura por donde pasa la lengüeta
      const sx0 = (hw - tabW) / 2 - c, sx1 = sx0 + tabW + 2 * c, sy0 = bridge, sy1 = bridge + slotH;
      const holder = { name: 'Soporte de bisagra', w: hw, h: hh, place: 'back', holes: [[[sx0 + k, sy0 + k], [sx1 - k, sy0 + k], [sx1 - k, sy1 - k], [sx0 + k, sy1 - k]]], pts: rect(hw, hh), th: t,
        axes: { eu: [1, 0, 0], ev: [0, -1, 0], ew: [0, 0, 1], o: [W / 2 - hw / 2, H + t + c + bridge, D], out: [0, 0, 1] } };
      panels.push(holder);
      layoutExtra.push(holder);
      if (tc > 0) {
        // Cubierta aparte: igual de grande que la tapa, se pega encima; la muesca de atrás deja libre el soporte al abrir
        const nx0 = W / 2 - hw / 2 - c + k, nx1 = W / 2 + hw / 2 + c - k, nd = tc + t + 1.5;
        const coverPts = cleanPolygon([[-k, -k], [W + k, -k], [W + k, D + k], [nx1, D + k], [nx1, D - nd + k], [nx0, D - nd + k], [nx0, D + k], [-k, D + k]]);
        hingeCover = { name: 'Cubierta de la tapa', w: W, h: D, place: 'top', holes: [], pts: coverPts, th: tc, color: 0xa9743f,
          axes: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [0, H + t, 0], out: [0, 1, 0] } };
        panels.push(hingeCover);
      }
      pivotAxis = [0, H + t, D];
    }
    const divs = boxDividers(s, { W, D, t, fw, kerf, innerTop, fingers }, panels.find(q => q.place === 'bottom'));
    if (!divs) return null;
    const byPlace = pl => panels.find(q => q.place === pl);
    const layout = [['front', 'back'], ['left', 'right'], ['bottom', 'top']].map(row => row.map(byPlace));
    if (platePanel) layout[2] = [platePanel];
    if (hingeCover) layout.push([hingeCover]);
    if (layoutExtra.length) layout.push(layoutExtra);
    for (let i = 0; i < divs.length; i += 4) layout.push(divs.slice(i, i + 4));
    if (wall && s.p.colgar !== 'no') hangingHoles(s, panels.find(q => q.place === 'bottom'), { W, D, t, k });
    // Cubierta de otra madera: paneles lisos pegados por fuera (sin dedos); cada uno es una pieza más del plano de corte
    if (s.p.cubierta === 'si') {
      const c = s.p.grosorCub && String(s.p.grosorCub).trim() ? len(s, 'grosorCub') : t;
      if (!(c > 0) || !Number.isFinite(c)) return null;
      const caras = s.p.cubiertaCaras || 'todas', covers = [];
      const addC = (name, w, h, place, eu, ev, ew, o, out) => covers.push({ name, w, h, place, holes: [], pts: rect(w, h), th: c, color: 0xa9743f, axes: { eu, ev, ew, o, out } });
      // Dos de las cubiertas son más largas (suman el grosor de la chapa en cada punta) para cerrar las esquinas al ras:
      // los lados por defecto, o frente y atrás si se elige.
      const fL = s.p.cubiertaLargas === 'frente', ex = fL ? c : 0, sx = fL ? 0 : c;
      addC('Cubierta Frente', W + 2 * ex, H, 'front', [1, 0, 0], [0, -1, 0], [0, 0, 1], [-ex, H, -c], [0, 0, -1]);
      if (caras !== 'frente') {
        addC('Cubierta Atrás', W + 2 * ex, H, 'back', [-1, 0, 0], [0, -1, 0], [0, 0, -1], [W + ex, H, D + c], [0, 0, 1]);
        addC('Cubierta Lado izquierdo', D + 2 * sx, H, 'left', [0, 0, 1], [0, -1, 0], [1, 0, 0], [-c, H, -sx], [-1, 0, 0]);
        addC('Cubierta Lado derecho', D + 2 * sx, H, 'right', [0, 0, -1], [0, -1, 0], [-1, 0, 0], [W + c, H, D + sx], [1, 0, 0]);
        if (caras === 'todas') addC('Cubierta Base', W + 2 * c, D + 2 * c, 'bottom', [1, 0, 0], [0, 0, 1], [0, 1, 0], [-c, -c, -c], [0, -1, 0]);
        if (caras === 'todas' && lid) addC('Cubierta Tapa', W + 2 * c, D + 2 * c, 'top', [1, 0, 0], [0, 0, 1], [0, -1, 0], [-c, H + c, -c], [0, 1, 0]);
      }
      // Bisagra de espigas: las cubiertas de los lados dejan el espacio (agujero) por donde sale la lengüeta de la tapa
      if (pivotHole) {
        const circle = (cx, cy, r) => Array.from({ length: 28 }, (_, i) => [cx + r * Math.cos(i * Math.PI / 14), cy + r * Math.sin(i * Math.PI / 14)]);
        for (const cv of covers) {
          if (cv.name === 'Cubierta Lado izquierdo') cv.holes.push(circle(pivotHole.zh + sx, pivotHole.vh, pivotHole.r));
          if (cv.name === 'Cubierta Lado derecho') cv.holes.push(circle(D + sx - pivotHole.zh, pivotHole.vh, pivotHole.r));
        }
      }
      panels.push(...covers);
      for (let i = 0; i < covers.length; i += 3) layout.push(covers.slice(i, i + 3));
    }
    return { W, D, H, t, fingers, lid, slide, hinge: hinge || pivote || vivo, hingePivot: vivo ? [0, H, 0] : pivotAxis, hingeAxis: vivo ? 'z' : 'x', hingeMax: hingeMaxDeg, sep, panels, dividers: divs, layout, wall };
  }

  // Bandeja de pared: dos agujeros para tornillos cerca del borde de arriba (en las celdas de las esquinas)
  function hangingHoles(s, base, { W, D, t, k }) {
    if (!base) return;
    const nx = Math.max(1, Math.min(20, Math.round(num(s, 'divX', 1)) || 1)), nz = Math.max(1, Math.min(20, Math.round(num(s, 'divZ', 1)) || 1));
    const cx = (W - 2 * t - (nx - 1) * t) / nx, cz = (D - 2 * t - (nz - 1) * t) / nz, r = 3.5;
    if (cx < 2 * r + 6 || cz < 24) return; // las celdas son muy chicas para los agujeros
    const v = D - t - 10; // la pared "Atrás" es el borde de arriba de la bandeja
    const xs = nx === 1 ? [W * 0.25, W * 0.75] : [t + cx / 2, t + (nx - 1) * (cx + t) + cx / 2];
    for (const x of xs) base.holes.push(Array.from({ length: 24 }, (_, i) => [x + (r - k) * Math.cos(i * Math.PI / 12), v + (r - k) * Math.sin(i * Math.PI / 12)]));
  }

  window.__evergreen = { model: id => modelOf(byId(id), true), test: () => ({ doc, byId, allShapes, separateMany, openAssembleDialog, importObject, evaluateParams, evaluateAll, evalCache, loadTemplate, fullRender, setSel: ids => { sel = new Set(ids); }, build3DPieces, v3, traceImageData, grayOf, otsuLevel, splitPieces, loopArea }) }; // para pruebas
  // «Nombres»: etiqueta cada pieza de las cajas (Frente, Atrás, Lado izquierdo…) en el lienzo y en el 3D; solo para ver, no se exporta
  const NAMES_KEY = 'evergreen-love-studio:nombres-piezas';
  const showNames = (() => { try { return localStorage.getItem(NAMES_KEY) !== 'no'; } catch (e) { return true; } })();
  const names = { on: showNames, on3d: false };   // en la vista 3D los nombres de las piezas salen apagados; se prenden con el botón «Nombres» de esa vista
  const setNames = on => { names.on = on; try { localStorage.setItem(NAMES_KEY, on ? 'si' : 'no'); } catch (e) { /* sin almacenamiento */ } };
  const modelOf = (s, forView) => !s ? null
    : s.type === 'basket' ? basketModel(s, forView)
    : s.type === 'taper' ? taperModel(s, forView)
    : s.type === 'cone' ? coneModel(s, forView)
    : s.type === 'planter' ? planterModel(s, forView)
    : boxModel(s, forView);
  // Engrosa o adelgaza un contorno cerrado (mm); devuelve los puntos
  const growPoly = (pts, d) => d ? ((offsetPolys([{ closed: true, pts }], d)[0] || { pts }).pts) : pts;

  /* ----- Caja cónica: paredes inclinadas (más ancha arriba o abajo) ----- */
  // Se arma pegando: las cuatro paredes trapezoidales se apoyan sobre la base. Coordenadas 3D: X ancho, Y alto, Z largo.
  function taperModel(s, forView = false) {
    const t = len(s, 't', 3), sep = len(s, 'sep', 5), kerf = forView ? 0 : len(s, 'kerf', 0), k = kerf / 2;
    const Wb = len(s, 'ancho', 100), Db = len(s, 'prof', 80), Wt = len(s, 'anchoArr', 140), Dt = len(s, 'largoArr', 120), H = len(s, 'alto', 80);
    const lid = s.p.tapa === 'si';
    const joint = CL ? (s.p.uniones || 'planas') : 'planas';
    // Dedos por esquina: Frente/Atrás con Lado izquierdo/derecho (como se llaman las piezas), y la base aparte
    const on = k => s.p[k] !== 'no';
    const cFI = joint === 'custom' ? on('cFI') : joint !== 'planas', cFD = joint === 'custom' ? on('cFD') : joint !== 'planas';
    const cAI = joint === 'custom' ? on('cAI') : joint !== 'planas', cAD = joint === 'custom' ? on('cAD') : joint !== 'planas';
    const cornerF = cFI || cFD || cAI || cAD, baseF = joint === 'custom' ? on('baseDedos') : joint === 'dedos';
    if (![t, sep, kerf, Wb, Db, Wt, Dt, H].every(Number.isFinite) || t <= 0 || Wb <= 4 * t || Db <= 4 * t || Wt <= 4 * t || Dt <= 4 * t || H <= 2 * t) return null;
    const dW = (Wt - Wb) / 2, dD = (Dt - Db) / 2;
    const Lf = Math.hypot(H, dD), Ls = Math.hypot(H, dW); // largo inclinado de frente/atrás y de los lados
    const E = Math.hypot(H, dW, dD);                        // largo de cada esquina inclinada
    const alW = Math.atan(dW / H), alD = Math.atan(dD / H); // inclinación (+ = se abre hacia arriba)
    const tW = Math.tan(alW), tD = Math.tan(alD);
    const hW = t / Math.cos(alW), hD = t / Math.cos(alD);   // grosor horizontal de las paredes laterales / de frente y atrás
    if (Dt - 2 * hD <= t || Db - 2 * hD <= t) return null;   // los lados se acortan en las esquinas pegadas
    const ox = Math.max(0, dW), oz = Math.max(0, dD);
    const yb = baseF ? 0 : t, yT = yb + H;                 // altura donde empiezan y terminan las paredes
    const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v) || 0));
    const odd = n => { n = Math.max(1, n); return n % 2 === 0 ? n - 1 : n; };

    // ----- Dedos de las esquinas (a lo largo de la esquina inclinada) y de la base -----
    const byCount = s.p.dedoModo === 'cantidad', fw = Math.max(1, len(s, 'dedo', 10));
    let nSeg = byCount ? 2 * clampInt(num(s, 'nEsq', 3), 1, 60) - 1 : odd(Math.floor(E / fw));
    while (nSeg > 1 && E / nSeg < 1.5 * t) nSeg -= 2;
    const cosD = (dW * dD) / (Lf * Ls), recess = t / Math.sqrt(Math.max(0.05, 1 - cosD * cosD)); // profundidad del hueco (ángulo entre paredes)
    const baseSegs = L => { let n = byCount ? 2 * clampInt(num(s, 'nBaseT', 2), 0, 40) + 1 : odd(Math.floor(L / fw)); while (n > 1 && L / n < 1.5 * t) n -= 2; return n; };
    const nbW = baseF ? baseSegs(Wb) : 1, nbD = baseF ? baseSegs(Db) : 1;
    // Rango (a lo largo de la pared, medido desde su esquina de abajo) que ocupa un listón horizontal de grosor t a la altura yr
    const slotAB = (al, yr) => [(yr - t * Math.max(0, Math.sin(al))) / Math.cos(al), (yr + t + t * Math.max(0, -Math.sin(al))) / Math.cos(al)];

    // ----- Anillos de refuerzo: marcos horizontales con pestañas que cruzan las paredes por ranuras -----
    const nR = clampInt(num(s, 'nAnillos', 0), 0, 3);
    const rings = [];
    for (let j = 0; j < nR; j++) {
      const yr = H * (j + 1) / (nR + 1) - t / 2, ym = yr + t / 2;
      const xL = -ym * tW, xR = Wb + ym * tW, zF = -ym * tD, zB = Db + ym * tD;
      const tabWf = Math.max(8, Math.min(40, (xR - xL) * 0.4)), tabWs = Math.max(8, Math.min(40, (zB - zF) * 0.4));
      rings.push({ yr, xL, xR, zF, zB, tabWf, tabWs });
    }

    const polysOf = ps => fromC(ps);
    const union = list => polysOf(clip(CL.ClipType.ctUnion, toC(list.map(pts => ({ closed: true, pts })))));
    const bigger = list => list.reduce((a, b) => polyArea(b.pts) > polyArea(a.pts) ? b : a, list[0]);

    // Pared trapezoidal con dedos en las dos esquinas, pestañas/muescas de la base y ranuras para los anillos.
    // pat: 'A' (frente/atrás: dedos en los segmentos pares) o 'B' (lados: muescas en los pares).
    // fingL / fingR: la esquina de ese lado lleva dedos. Las paredes laterales (pat 'B') se acortan donde la esquina va pegada.
    const wall = (wTop, wBot, hh, pat, al, nBot, tabW, fingL, fingR) => {
      const off = (wTop - wBot) / 2;
      const shL = pat === 'B' && !fingL ? hD : 0, shR = pat === 'B' && !fingR ? hD : 0;
      const TL = [shL, 0], TR = [wTop - shR, 0], BR = [wTop - off - shR, hh], BL = [off + shL, hh];
      const cuts = [];
      if (fingL || fingR) {
        for (const [P0, P1, left] of [[TL, BL, true], [TR, BR, false]]) {
          if (left ? !fingL : !fingR) continue;
          const dx = P1[0] - P0[0], dy = P1[1] - P0[1], Lh = Math.hypot(dx, dy), e = [dx / Lh, dy / Lh];
          const inn = left ? [e[1], -e[0]] : [-e[1], e[0]]; // hacia adentro de la pared
          const seg = Lh / nSeg;
          for (let i = 0; i < nSeg; i++) {
            if ((pat === 'A') !== (i % 2 === 1)) continue; // A: se hunden los impares; B: los pares
            const u0 = i === 0 ? -3 : i * seg, u1 = i === nSeg - 1 ? Lh + 3 : (i + 1) * seg;
            const A = [P0[0] + e[0] * u0, P0[1] + e[1] * u0], B = [P0[0] + e[0] * u1, P0[1] + e[1] * u1];
            cuts.push([[A[0] - inn[0] * 2, A[1] - inn[1] * 2], [B[0] - inn[0] * 2, B[1] - inn[1] * 2],
              [B[0] + inn[0] * recess, B[1] + inn[1] * recess], [A[0] + inn[0] * recess, A[1] + inn[1] * recess]]);
          }
        }
      }
      if (baseF && nBot > 2) { // muescas en el borde de abajo donde entran las pestañas de la base
        const hn = slotAB(al, 0)[1] + 0.1, sb = wBot / nBot;
        for (let i = 1; i < nBot; i += 2) cuts.push([[off + i * sb, hh - hn], [off + (i + 1) * sb, hh - hn], [off + (i + 1) * sb, hh + 2], [off + i * sb, hh + 2]]);
      }
      let pts = [TL, TR, BR, BL];
      if (cuts.length) {
        const res = fromC(clip(CL.ClipType.ctDifference, toC([{ closed: true, pts }]), toC(cuts.map(c => ({ closed: true, pts: c })))));
        if (res.length) pts = bigger(res).pts;
      }
      const holes = [];
      for (const rg of rings) { // ranuras para las pestañas de los anillos (centradas en la pared)
        const [alo, ahi] = slotAB(al, rg.yr), uc = wTop / 2, hw = tabW(rg) / 2 + 0.1;
        holes.push([[uc - hw, hh - ahi - 0.1], [uc + hw, hh - ahi - 0.1], [uc + hw, hh - alo + 0.1], [uc - hw, hh - alo + 0.1]]);
      }
      return { pts, holes, off };
    };
    // Pone un polígono (y sus agujeros) con su esquina en (0, 0), ajusta kerf y calcula dónde queda en 3D
    const place = (name, shape, eu, ev, ew, O, out) => {
      const outline = growPoly(shape.pts, k), holes = (shape.holes || []).map(hl => growPoly(hl, -k));
      const b = polyBox(outline), mx = b[0], my = b[1];
      const sh = ([x, y]) => [x - mx, y - my];
      return { name, w: b[2] - b[0], h: b[3] - b[1], pts: outline.map(sh), holes: holes.map(hl => hl.map(sh)),
        axes: { eu, ev, ew, o: [O[0] + mx * eu[0] + my * ev[0], O[1] + mx * eu[1] + my * ev[1], O[2] + mx * eu[2] + my * ev[2]], out } };
    };
    // Cada pared usa sus dos esquinas (en el plano de cada pieza, "izquierda" es donde empieza su eje)
    const Ff = wall(Wt, Wb, Lf, 'A', alD, nbW, rg => rg.tabWf, cFI, cFD);   // frente: izq = Lado izquierdo, der = Lado derecho
    const Fb = wall(Wt, Wb, Lf, 'A', alD, nbW, rg => rg.tabWf, cAD, cAI);   // atrás (está invertida): izq = Lado derecho
    const Sl = wall(Dt, Db, Ls, 'B', alW, nbD, rg => rg.tabWs, cFI, cAI);   // lado izquierdo: izq = Frente, der = Atrás
    const Sr = wall(Dt, Db, Ls, 'B', alW, nbD, rg => rg.tabWs, cAD, cFD);   // lado derecho: izq = Atrás, der = Frente
    const panels = [
      place('Frente', Ff, [1, 0, 0], [0, -H / Lf, dD / Lf], [0, dD / Lf, H / Lf], [ox - dW, yT, oz - dD], [0, 0, -1]),
      place('Atrás', Fb, [-1, 0, 0], [0, -H / Lf, -dD / Lf], [0, dD / Lf, -H / Lf], [ox + Wb + dW, yT, oz + Db + dD], [0, 0, 1]),
      place('Lado izquierdo', Sl, [0, 0, 1], [dW / Ls, -H / Ls, 0], [H / Ls, dW / Ls, 0], [ox - dW, yT, oz - dD], [-1, 0, 0]),
      place('Lado derecho', Sr, [0, 0, -1], [-dW / Ls, -H / Ls, 0], [-H / Ls, dW / Ls, 0], [ox + Wb + dW, yT, oz + Db + dD], [1, 0, 0]),
    ];

    // Base: lisa, o con pestañas que entran en las muescas de las cuatro paredes
    const flat = [0, 0, 1], up = [0, 1, 0], xAxis = [1, 0, 0];
    if (baseF) {
      const tipL = -(t / 2) * tW, tipR = Wb + (t / 2) * tW, tipF = -(t / 2) * tD, tipB = Db + (t / 2) * tD;
      const body = [[tipL + hW, tipF + hD], [tipR - hW, tipF + hD], [tipR - hW, tipB - hD], [tipL + hW, tipB - hD]];
      const parts = [body];
      const sw = Wb / nbW, sd = Db / nbD;
      for (let i = 1; i < nbW; i += 2) {
        parts.push([[i * sw, tipF], [(i + 1) * sw, tipF], [(i + 1) * sw, tipF + hD + 0.5], [i * sw, tipF + hD + 0.5]]);
        parts.push([[i * sw, tipB - hD - 0.5], [(i + 1) * sw, tipB - hD - 0.5], [(i + 1) * sw, tipB], [i * sw, tipB]]);
      }
      for (let i = 1; i < nbD; i += 2) {
        parts.push([[tipL, i * sd], [tipL + hW + 0.5, i * sd], [tipL + hW + 0.5, (i + 1) * sd], [tipL, (i + 1) * sd]]);
        parts.push([[tipR - hW - 0.5, i * sd], [tipR, i * sd], [tipR, (i + 1) * sd], [tipR - hW - 0.5, (i + 1) * sd]]);
      }
      panels.push(place('Base', { pts: bigger(union(parts)).pts }, xAxis, flat, up, [ox, 0, oz], [0, -1, 0]));
    } else {
      panels.push(place('Base', { pts: [[0, 0], [Wb, 0], [Wb, Db], [0, Db]] }, xAxis, flat, up, [ox, 0, oz], [0, -1, 0]));
    }
    // Cubierta decorativa: paneles lisos de otra madera que se pegan por fuera de cada pared (sin dedos)
    if (s.p.cubierta === 'si') {
      const c = s.p.grosorCub && String(s.p.grosorCub).trim() ? len(s, 'grosorCub') : t;
      if (!(c > 0) || !Number.isFinite(c)) return null;
      // Frente y atrás cubren el ancho exacto; los lados son más largos (grosor de la cubierta en cada punta) para cerrar la esquina al ras.
      // Sobrante por lado opcional (0 por defecto): ensancha cada panel si quieres rebasar y lijar después.
      const mg = s.p.margenCub && String(s.p.margenCub).trim() ? len(s, 'margenCub') : 0;
      if (!Number.isFinite(mg) || mg < 0) return null;
      const cD = c / Math.cos(alD), trap = (wTop, wBot, hh) => { const off = (wTop - wBot) / 2; return { pts: [[0, 0], [wTop + 2 * mg, 0], [wTop + 2 * mg - off, hh], [off, hh]] }; };
      const cover = (name, shape, eu, ev, ew, O, out, du) => {
        const P = place(name, shape, eu, ev, ew, [O[0] + eu[0] * du - ew[0] * c, O[1] + eu[1] * du - ew[1] * c, O[2] + eu[2] * du - ew[2] * c], out);
        P.th = c; P.color = 0xa9743f; panels.push(P);
      };
      const longFB = s.p.cubiertaLargas === 'frente', cW0 = c / Math.cos(alW), exF = longFB ? cW0 : 0, exS = longFB ? 0 : cD;
      cover('Cubierta Frente', trap(Wt + 2 * exF, Wb + 2 * exF, Lf), [1, 0, 0], [0, -H / Lf, dD / Lf], [0, dD / Lf, H / Lf], [ox - dW, yT, oz - dD], [0, 0, -1], -exF - mg);
      if (s.p.cubiertaCaras !== 'frente') {
      cover('Cubierta Atrás', trap(Wt + 2 * exF, Wb + 2 * exF, Lf), [-1, 0, 0], [0, -H / Lf, -dD / Lf], [0, dD / Lf, -H / Lf], [ox + Wb + dW, yT, oz + Db + dD], [0, 0, 1], -exF - mg);
      cover('Cubierta Lado izquierdo', trap(Dt + 2 * exS, Db + 2 * exS, Ls), [0, 0, 1], [dW / Ls, -H / Ls, 0], [H / Ls, dW / Ls, 0], [ox - dW, yT, oz - dD], [-1, 0, 0], -exS - mg);
      cover('Cubierta Lado derecho', trap(Dt + 2 * exS, Db + 2 * exS, Ls), [0, 0, -1], [-dW / Ls, -H / Ls, 0], [-H / Ls, dW / Ls, 0], [ox + Wb + dW, yT, oz + Db + dD], [1, 0, 0], -exS - mg);
      const cW = c / Math.cos(alW), bw = Wb + 2 * cW, bd = Db + 2 * cD;
      const bc = place('Cubierta Base', { pts: [[0, 0], [bw, 0], [bw, bd], [0, bd]] }, [1, 0, 0], [0, 0, 1], [0, 1, 0], [ox - cW, -c, oz - cD], [0, -1, 0]);
      bc.th = c; bc.color = 0xa9743f; panels.push(bc);
      }
    }
    // Anillos de refuerzo
    const band = s.p.bandaAnillo && String(s.p.bandaAnillo).trim() ? len(s, 'bandaAnillo') : 14;
    rings.forEach((rg, j) => {
      const { xL, xR, zF, zB, tabWf, tabWs } = rg;
      const body = [[xL + hW, zF + hD], [xR - hW, zF + hD], [xR - hW, zB - hD], [xL + hW, zB - hD]];
      const cx = Wb / 2, cz = Db / 2;
      const parts = [body,
        [[cx - tabWf / 2, zF], [cx + tabWf / 2, zF], [cx + tabWf / 2, zF + hD + 0.5], [cx - tabWf / 2, zF + hD + 0.5]],
        [[cx - tabWf / 2, zB - hD - 0.5], [cx + tabWf / 2, zB - hD - 0.5], [cx + tabWf / 2, zB], [cx - tabWf / 2, zB]],
        [[xL, cz - tabWs / 2], [xL + hW + 0.5, cz - tabWs / 2], [xL + hW + 0.5, cz + tabWs / 2], [xL, cz + tabWs / 2]],
        [[xR - hW - 0.5, cz - tabWs / 2], [xR, cz - tabWs / 2], [xR, cz + tabWs / 2], [xR - hW - 0.5, cz + tabWs / 2]]];
      const shape = { pts: bigger(union(parts)).pts, holes: [] };
      const bx0 = body[0][0] + band, bz0 = body[0][1] + band, bx1 = body[2][0] - band, bz1 = body[2][1] - band;
      if (bx1 - bx0 > 8 && bz1 - bz0 > 8) shape.holes.push([[bx0, bz0], [bx1, bz0], [bx1, bz1], [bx0, bz1]]);
      panels.push(place(`Anillo ${j + 1}`, shape, xAxis, flat, up, [ox, yb + rg.yr, oz], [0, 1, 0]));
    });
    if (lid) panels.push(place('Tapa', { pts: [[0, 0], [Wt, 0], [Wt, Dt], [0, Dt]] }, xAxis, flat, up, [ox - dW, yT, oz - dD], [0, 1, 0]));
    return { W: Math.max(Wb, Wt), D: Math.max(Db, Dt), H: yT + (lid ? t : 0), t, fingers: cornerF, sep, panels, dividers: [], layout: [panels],
      taper: { angW: alW / DEG, angD: alD / DEG, joint, nSeg, nbW, nbD, nRings: rings.length, E, corners: [cFI, cFD, cAI, cAD].filter(Boolean).length, baseF } };
  }

  /* ----- Cono con bisagra viva: una pared que se enrolla (abanico) y una base redonda ----- */
  function coneModel(s, forView = false) {
    const t = len(s, 't', 3), sep = len(s, 'sep', 5), kerf = forView ? 0 : len(s, 'kerf', 0), k = kerf / 2;
    const Db = len(s, 'd', 60), Dt = len(s, 'dArr', 100), H = len(s, 'alto', 110);
    const given = key => s.p[key] && String(s.p[key]).trim();
    const Lc = given('largo') ? len(s, 'largo') : 20, br = given('puente') ? len(s, 'puente') : 3, pa = given('paso') ? len(s, 'paso') : 2;
    if (![t, sep, kerf, Db, Dt, H, Lc, br, pa].every(Number.isFinite) || t <= 0 || H <= 2 * t || Db < 10 || Dt < 10 || Math.abs(Db - Dt) < 2 || Lc < 2 || br < 0.5 || pa < 0.8) return null;
    const Rb = Db / 2, Rt = Dt / 2, Rmax = Math.max(Rb, Rt), Rmin = Math.min(Rb, Rt);
    const sl = Math.hypot(H, Rmax - Rmin);            // largo de la pared sobre la inclinación
    const Aout = sl * Rmax / (Rmax - Rmin), Ain = Aout - sl; // radios del abanico desplegado
    const theta = 2 * Math.PI * Rmax / Aout;                 // ángulo del abanico
    if (!(theta > 0.05 && theta < 2 * Math.PI - 0.05)) return null;
    const th = t * sl / H; // grosor horizontal de la pared
    const comb = (s.p.cierre || 'si') === 'si';
    const nT = comb ? Math.max(2, Math.floor(sl / 30)) : 0, tw = comb ? Math.min(12, sl / nT * 0.5) : 0, pl = 8;
    const P = (r, a) => [r * Math.sin(a), r * Math.cos(a)];
    const a0 = -theta / 2, a1 = theta / 2;
    const arcAng = (r, from, to) => { const n = Math.max(2, segs(r, Math.abs(to - from))); return Array.from({ length: n + 1 }, (_, i) => from + (to - from) * i / n); };
    const dirIn = a => [-Math.cos(a), Math.sin(a)]; // hacia donde disminuye el ángulo (sentido del peine)
    const off = (pt, d, l) => [pt[0] + d[0] * l, pt[1] + d[1] * l];
    const cs = Array.from({ length: nT }, (_, j) => Ain + sl * (j + 0.5) / nT); // centros de las pestañas (radios)
    const outline = [];
    for (const a of arcAng(Aout, a0, a1)) outline.push(P(Aout, a));
    // borde derecho (de afuera hacia adentro) con las muescas del peine
    for (let j = nT - 1; j >= 0; j--) {
      const rh = P(cs[j] + tw / 2, a1), rl = P(cs[j] - tw / 2, a1), d = dirIn(a1);
      outline.push(rh, off(rh, d, pl), off(rl, d, pl), rl);
    }
    if (Ain > 0.5) for (const a of arcAng(Ain, a1, a0)) outline.push(P(Ain, a)); else outline.push([0, 0]);
    // borde izquierdo (de adentro hacia afuera) con las pestañas del peine
    for (let j = 0; j < nT; j++) {
      const rl = P(cs[j] - tw / 2, a0), rh = P(cs[j] + tw / 2, a0), d = dirIn(a0);
      outline.push(rl, off(rl, d, pl), off(rh, d, pl), rh);
    }
    // Líneas de la bisagra: rayos desde el centro del abanico, en tramos alternados
    const lines = [];
    const m0 = 4, rMin = Ain + m0, Lr = sl - 2 * m0, edgeM = (comb ? pl : 0) + 6;
    const rMid = (Ain + Aout) / 2, cnt = Math.max(1, Math.floor(theta / (pa / rMid))), da = theta / cnt;
    if (cnt * (Lr / (Lc + br) + 1) > 12000) return null; // demasiadas líneas: sube la separación
    for (let i = 0; i < cnt; i++) {
      const a = a0 + (i + 0.5) * da, ph = (i % 2) * (Lc + br) / 2;
      for (let p0 = -ph; p0 < Lr; p0 += Lc + br) {
        const st = Math.max(0, p0), en = Math.min(Lr, p0 + Lc);
        if (en - st < 1) continue;
        const r1 = rMin + st, r2 = rMin + en;
        if (Math.min(a - a0, a1 - a) * r1 < edgeM) continue; // deja macizo cerca del cierre
        lines.push([P(r1, a), P(r2, a)]);
      }
    }
    const outG = growPoly(outline, k);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of outG) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    const sh = ([x, y]) => [x - x0, y - y0];
    const panels = [{ name: 'Pared del cono', w: x1 - x0, h: y1 - y0, pts: outG.map(sh), holes: [], lines: lines.map(l => l.map(sh)) }];
    const Rbase = Math.max(3, Rb - th);
    if ((s.p.baseDisco || 'si') !== 'no') {
      const n = Math.max(24, segs(Rbase, 2 * Math.PI));
      const disc = growPoly(Array.from({ length: n }, (_, i) => [Rbase + Rbase * Math.cos(i * 2 * Math.PI / n), Rbase + Rbase * Math.sin(i * 2 * Math.PI / n)]), k);
      panels.push({ name: 'Base', w: 2 * Rbase, h: 2 * Rbase, pts: disc, holes: [] });
    }
    return { W: 2 * Rmax, D: 2 * Rmax, H: H + t, t, fingers: false, sep, panels, dividers: [], layout: [panels],
      cone: { Rb, Rt, H, t, th, theta, sl, Aout, Ain, Rbase, base: panels.length > 1 } };
  }

  /* ----- Maceta / arreglo floral: pared flexible (living hinge) redonda o media redonda ----- */
  // Una sola tira se curva alrededor de la base; se cierra con rompecabezas o dedos y la base entra por muescas, así que no se desarma.
  function planterModel(s, forView = false) {
    const t = len(s, 't', 3), sep = len(s, 'sep', 5), kerf = forView ? 0 : len(s, 'kerf', 0), k = kerf / 2;
    const Dm = len(s, 'd', 100), H = len(s, 'alto', 100), fw = len(s, 'dedo', 10);
    const given = key => s.p[key] && String(s.p[key]).trim();
    const Lc = given('largo') ? len(s, 'largo') : 20, br = given('puente') ? len(s, 'puente') : 3, pa = given('paso') ? len(s, 'paso') : 2;
    const half = s.p.forma === 'media', puzzle = (s.p.cierre || 'rompecabezas') === 'rompecabezas';
    const nTab = Math.max(3, Math.min(60, Math.round(num(s, 'nTab', 8)) || 8)), nA = Math.max(0, Math.min(3, Math.round(num(s, 'nAros', 1)) || 0));
    if (![t, sep, kerf, Dm, H, fw, Lc, br, pa].every(Number.isFinite) || t <= 0 || Dm < 12 * t || Dm < 40 || H < 6 * t + 12 || Lc < 2 || br < 0.5 || pa < 0.8 || fw < 3) return null;
    const R = Dm / 2, Rm = R - t / 2, Ri = R - t;                    // radio exterior, de la fibra neutra y del interior
    const arcLen = (half ? 1 : 2) * Math.PI * Rm, flatH = half ? Rm : 0, wc = half ? Math.max(6, 2.5 * t) : 0;
    const L = 2 * flatH + 2 * wc + arcLen;
    const tw = Math.max(4, Math.min(fw, 14, L / (nTab * 2.2)));      // ancho de cada pestaña de la base
    const pl = 8;                                                    // profundidad del cierre
    const clampBack = half ? 0 : 0;
    // Punto de la pared (en el plano de la planta) a la distancia s desde el inicio de la tira, y hacia dónde mira el exterior
    const pathAt = x => {
      if (!half) { const a = x / Rm; return { p: [Rm * Math.cos(a), -Rm * Math.sin(a)], n: [Math.cos(a), -Math.sin(a)] }; }
      if (x < flatH) return { p: [x, 0], n: [0, 1] };
      if (x < flatH + wc) return { p: [Rm, 0], n: [1, 0], corner: true };
      if (x < flatH + wc + arcLen) { const a = (x - flatH - wc) / Rm; return { p: [Rm * Math.cos(a), -Rm * Math.sin(a)], n: [Math.cos(a), -Math.sin(a)] }; }
      if (x < flatH + 2 * wc + arcLen) return { p: [-Rm, 0], n: [-1, 0], corner: true };
      return { p: [-Rm + (x - (flatH + 2 * wc + arcLen)), 0], n: [0, 1] };
    };
    const inCorner = x => half && ((x > flatH - tw / 2 - 1 && x < flatH + wc + tw / 2 + 1) || (x > flatH + wc + arcLen - tw / 2 - 1 && x < flatH + 2 * wc + arcLen + tw / 2 + 1));
    const evenly = (n, margin) => Array.from({ length: n }, (_, i) => margin + (L - 2 * margin) * (i + 0.5) / n).filter(x => !inCorner(x));
    const mClose = pl + tw / 2 + 5;
    const tabsAt = evenly(nTab, mClose), slotAt = nA ? evenly(4, mClose + 4) : [];
    const polysOf = fromC;
    const union = list => polysOf(clip(CL.ClipType.ctUnion, toC(list.map(pts => ({ closed: true, pts })))));
    const diff = (a, list) => polysOf(clip(CL.ClipType.ctDifference, toC([{ closed: true, pts: a }]), toC(list.map(pts => ({ closed: true, pts })))));
    const bigger = list => list.reduce((a, b) => polyArea(b.pts) > polyArea(a.pts) ? b : a, list[0]);
    const rectP = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const circP = (cx, cy, r) => Array.from({ length: 24 }, (_, i) => [cx + r * Math.cos(i * Math.PI / 12), cy + r * Math.sin(i * Math.PI / 12)]);

    // ----- Pared (tira) -----
    const cuts = [], adds = [];
    const top = 0, bot = H;
    if (puzzle) {
      const nK = Math.max(1, Math.round(H / 34)), rk = Math.min(5.5, H / nK * 0.3), nk = rk * 0.5, nl = rk * 0.9;
      for (let j = 0; j < nK; j++) {
        const yk = H * (j + 0.5) / nK;
        const knob = () => [rectP(0, yk - nk, nl + 0.2, yk + nk), circP(nl + rk * 0.7, yk, rk)];
        for (const p of knob()) adds.push(p.map(([x, y]) => [x + L, y]));   // cabeza que sale a la derecha
        for (const p of knob()) cuts.push(p.map(([x, y]) => [x - 0.2, y]));  // hueco a la izquierda
      }
    } else {
      const n = Math.max(3, 2 * Math.floor(H / (2 * Math.max(5, fw))) + 1), hs = H / n;
      for (let i = 0; i < n; i++) {
        if (i % 2 === 0) { adds.push(rectP(L - 0.2, i * hs, L + pl, (i + 1) * hs)); cuts.push(rectP(-0.2, i * hs, pl, (i + 1) * hs)); }
        else { adds.push(rectP(-pl, i * hs, 0.2, (i + 1) * hs)); cuts.push(rectP(L - pl, i * hs, L + 0.2, (i + 1) * hs)); }
      }
    }
    for (const x of tabsAt) cuts.push(rectP(x - tw / 2, bot - t, x + tw / 2, bot + 1));   // muescas donde entra la base
    let wallPts = union([rectP(0, top, L, bot), ...adds]).length ? bigger(union([rectP(0, top, L, bot), ...adds])).pts : rectP(0, top, L, bot);
    const dres = diff(wallPts, cuts);
    if (dres.length) wallPts = bigger(dres).pts;
    const holes = [];
    for (let j = 0; j < nA; j++) {
      const yc = H * (j + 1) / (nA + 1);
      for (const x of slotAt) holes.push(rectP(x - tw / 2, yc - t / 2, x + tw / 2, yc + t / 2));
    }
    // Líneas de la bisagra: paralelas al eje, solo en la parte que se curva
    const edge = (puzzle ? pl + 5 : pl + 4);
    const hx0 = half ? flatH + 1 : edge, hx1 = half ? flatH + 2 * wc + arcLen - 1 : L - edge;
    // Las líneas de la bisagra recorren toda la tira; solo se interrumpen justo donde hay una ranura para un aro (con 2 mm de margen)
    const slotRows = [];
    for (let j = 0; j < nA; j++) { const yc = H * (j + 1) / (nA + 1); slotRows.push([yc - t / 2 - 2, yc + t / 2 + 2]); }
    const hl = [];
    // Las líneas llegan hasta los bordes de arriba y de abajo (alternadas): una banda maciza en el borde impediría que la pared se curve
    for (const ln of hingeLines(hx0, 0, hx1 - hx0, H, Lc, br, pa)) {
      const x = ln.pts[0][0];
      let pieces = [[ln.pts[0][1], ln.pts[1][1]]];
      if (slotAt.some(sx => Math.abs(x - sx) < tw / 2 + 2)) {
        for (const [g0, g1] of slotRows) pieces = pieces.flatMap(([a, b]) => b <= g0 || a >= g1 ? [[a, b]] : [[a, Math.min(b, g0)], [Math.max(a, g1), b]].filter(([p, q]) => q > p));
      }
      for (const [a, b] of pieces) if (b - a > 1) hl.push({ closed: false, pts: [[x, a], [x, b]] });
    }
    if (hl.length > 14000) return null;
    const wallG = growPoly(wallPts, k);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of wallG) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    const sh = ([x, y]) => [x - x0, y - y0];
    const panels = [{ name: 'Pared flexible', w: x1 - x0, h: y1 - y0, pts: wallG.map(sh), holes: holes.map(hh => growPoly(hh, -k).map(sh)), lines: hl.map(l => l.pts.map(sh)) }];

    // ----- Base, refuerzo de base y aros (en planta) -----
    const body = (r) => { // círculo o media luna (con el borde recto en la cara interior de la pared de atrás)
      if (!half) { const nn = Math.max(24, segs(r, 2 * Math.PI)); return Array.from({ length: nn }, (_, i) => [r * Math.cos(i * 2 * Math.PI / nn), r * Math.sin(i * 2 * Math.PI / nn)]); }
      const y0f = -t / 2, p0 = Math.asin(Math.min(1, -y0f / r)), n = Math.max(12, segs(r, Math.PI - 2 * p0));
      return Array.from({ length: n + 1 }, (_, i) => { const a = p0 + (Math.PI - 2 * p0) * i / n; return [r * Math.cos(a), -r * Math.sin(a)]; });
    };
    const tabRect = x => {
      const { p, n } = pathAt(x), tg = [-n[1], n[0]];
      const q = (u, v) => [p[0] + tg[0] * u + n[0] * v, p[1] + tg[1] * u + n[1] * v];
      return [q(-tw / 2, -t / 2 - 0.4), q(tw / 2, -t / 2 - 0.4), q(tw / 2, t / 2), q(-tw / 2, t / 2)];
    };
    const withTabs = (pts, xs) => { const u = union([pts, ...xs.map(tabRect)]); return u.length ? bigger(u).pts : pts; };
    const basePlan = withTabs(body(Ri), tabsAt);
    const place = (name, pts, hs = []) => {
      const outG = growPoly(pts, k);
      let a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity;
      for (const [x, y] of outG) { if (x < a0) a0 = x; if (y < b0) b0 = y; if (x > a1) a1 = x; if (y > b1) b1 = y; }
      const sh2 = ([x, y]) => [x - a0, y - b0];
      return { name, w: a1 - a0, h: b1 - b0, pts: outG.map(sh2), holes: hs.map(hh => growPoly(hh, -k).map(sh2)) };
    };
    const pieces = [place('Base (con pestañas)', basePlan)];
    if ((s.p.refuerzo || 'si') !== 'no') pieces.push(place('Refuerzo de base (pegar encima)', body(Ri - 0.4)));
    const band = Math.max(8, Math.min(16, Ri * 0.18));
    const rings = [];
    for (let j = 0; j < nA; j++) {
      const outer = withTabs(body(Ri - 0.4), slotAt), inner = body(Math.max(6, Ri - band)).map(([x, y]) => [x, half ? y + (half ? 0 : 0) : y]);
      pieces.push(place(`Aro ${j + 1}`, outer, [inner]));
      rings.push({ outer, inner, y: H * (j + 1) / (nA + 1) });
    }
    const wallW = x1 - x0;
    return { W: 2 * R, D: half ? R + t : 2 * R, H, t, fingers: false, sep, panels: [...panels, ...pieces], dividers: [], layout: [[panels[0]], pieces],
      planter: { R, Rm, Ri, half, L, H, pathAt, hl: hl.map(l => l.pts), wallW, basePlan, rings, reinf: (s.p.refuerzo || 'si') !== 'no' ? body(Ri - 0.4) : null, hingeLines: hl.length, nTab: tabsAt.length, nSlots: slotAt.length } };
  }

  /* ----- Grabado de nombre o logo en la caja ----- */
  // Piezas donde se graba. Con varios cajones, cada frente decorativo (el de arriba primero).
  // Dónde queda cada pieza de la caja en el plano de corte (las más altas primero, en filas dentro de la cama)
  function boxPlacement(s, m) {
    const x0 = len(s, 'x'), y0 = len(s, 'y');
    if (m.libroPos) return new Map([...m.libroPos].map(([q, [px, py]]) => [q, [x0 + px, y0 + py]]));
    const pieces = m.layout.flat().filter(Boolean).sort((a, b) => b.h - a.h);
    const maxW = Math.max(doc.sheet.w - Math.max(0, x0), ...pieces.map(q => q.w));
    let x = x0, y = y0, shelf = 0;
    const placed = new Map();
    for (const q of pieces) {
      if (x > x0 && x - x0 + q.w > maxW) { x = x0; y += shelf + m.sep; shelf = 0; }
      placed.set(q, [x, y]);
      x += q.w + m.sep;
      shelf = Math.max(shelf, q.h);
    }
    return placed;
  }
  // Diseños dibujados sobre una pieza en el plano de corte (grabado, marcado, recortes): se ven también en la vista 3D
  function boxOverlays(s, m) {
    const out = new Map();
    if (!m || !m.layout) return out;
    const placed = boxPlacement(s, m), spots = [...placed].map(([q, [px, py]]) => ({ q, px, py, outline: q.pts.map(([u, v]) => [u + px, v + py]) }));
    const get = (q, px, py) => { let o = out.get(q); if (!o) { o = { engr: { polys: [], texts: [], images: [] }, holes: [] }; out.set(q, o); } return o; };
    for (const id of evalCache.keys()) {
      const sh = byId(id);
      if (!sh || id === s.id || SEPARABLE.has(sh.type) || (sh.type === 'import' && sh.asm)) continue;
      for (const it of worldCache.get(id) || []) {
        const b = bboxOfItems([it]);
        if (!b) continue;
        const c = [b.x + b.w / 2, b.y + b.h / 2], sp = spots.find(z => inPoly(c, z.outline));
        if (!sp) continue;
        const { px, py } = sp, o = get(sp.q);
        const mv = ([x, y]) => [x - px, y - py];
        if (it.op === 'grabado' || it.op === 'marcado') {
          for (const pl of it.polys) o.engr.polys.push({ closed: pl.closed, pts: pl.pts.map(mv), ...(pl.fill ? { fill: pl.fill } : {}), ...(it.op === 'marcado' ? { line: true } : {}) });
          for (const t of it.texts) o.engr.texts.push({ ...t, x: t.x - px, y: t.y - py });
          for (const g of it.images || []) o.engr.images.push({ ...g, x: g.x - px, y: g.y - py });
        } else if (it.op === 'corte') {
          for (const pl of it.polys) if (pl.closed && pl.pts.every(p => inPoly(p, sp.outline))) o.holes.push(pl.pts.map(mv));
        }
      }
    }
    return out;
  }

  function engraveTargets(s, m) {
    let where = s.p.grabadoEn || 'auto';
    if (where === 'auto') where = m.drawer ? 'cajon' : (m.slide || m.lid || m.hinge) ? 'tapa' : 'frente';
    const faces = m.panels.filter(q => q.face).sort((a, b) => a.faceIndex - b.faceIndex);
    if (faces.length && (where === 'cajon' || where === 'frente')) return faces.map((q, i) => ({ q, lid: false, i }));
    const find = n => m.panels.find(q => q.name === n);
    const q = (ENGRAVE_TARGETS[where] || []).map(find).find(Boolean) || find('Frente') || faces[0];
    return q ? [{ q, lid: ['Cubierta de la tapa', 'Tapa deslizante', 'Tapa', 'Mueble techo'].includes(q.name), i: 0 }] : [];
  }

  // Devuelve la pieza de grabado (op "grabado") centrada en la cara elegida, evitando dedos y huecos.
  function boxEngraving(s, m, placed) {
    const parts = String(s.p.grabadoTexto || '').split('|').map(x => x.trim());
    const asset = s.p.grabadoLogo && doc.assets && doc.assets[s.p.grabadoLogo];
    const all = { op: 'grabado', polys: [], texts: [], images: [] };
    for (const tg of engraveTargets(s, m)) {
      if (!placed.has(tg.q)) continue;
      // "Hilos | Botones": un nombre por cajón; un solo texto va en todos
      const str = parts.length > 1 ? (parts[tg.i] || '') : parts[0];
      const one = engraveOne(s, m, tg, str, asset, placed.get(tg.q));
      if (one) for (const k of ['polys', 'texts', 'images']) all[k].push(...one[k]);
    }
    return all.polys.length || all.texts.length || all.images.length ? all : null;
  }

  function engraveOne(s, m, tg, str, asset, [px, py]) {
    if (!str && !asset) return null;
    const { q } = tg;
    const mg = q.face ? 2.5 : m.t + 2; // margen: los frentes decorativos no llevan dedos
    let r = { x: mg, y: mg, w: q.w - 2 * mg, h: q.h - 2 * mg };
    // Si la pieza tiene un hueco (agarre), usa el espacio libre más grande arriba o abajo del hueco
    const holePts = (q.holes || []).flat();
    if (holePts.length) {
      const hy0 = Math.min(...holePts.map(p => p[1])), hy1 = Math.max(...holePts.map(p => p[1]));
      const above = { x: r.x, y: r.y, w: r.w, h: hy0 - 3 - r.y }, below = { x: r.x, y: hy1 + 3, w: r.w, h: r.y + r.h - hy1 - 3 };
      const best = above.h >= below.h ? above : below;
      if (best.h > 6) r = best;
    }
    if (r.w <= 2 || r.h <= 2) return null;
    const given = k => s.p[k] && String(s.p[k]).trim();
    let S = str ? (given('grabadoTam') ? len(s, 'grabadoTam') : Math.min(12, r.h * (asset ? 0.3 : 0.75))) : 0;
    const aspect = asset ? asset.h / asset.w : 0;
    let lw = 0;
    if (asset) lw = given('logoTam') ? len(s, 'logoTam') : Math.min(r.w * 0.6, Math.max(4, (r.h - (str ? S * 1.4 : 0)) * 0.9) / aspect);
    if (![S, lw].every(Number.isFinite)) return null;
    const textW = () => measureTextWidth(str, S, s.p.grabadoFuente);
    const gapF = str && asset ? 0.4 : 0;
    const totalW = Math.max(textW(), lw), totalH = lw * aspect + S * gapF + S;
    const k = Math.min(1, r.w / (totalW || 1), r.h / (totalH || 1)); // se achica si no cabe
    S *= k; lw *= k;
    const lh = lw * aspect, gap = S * gapF, H = lh + gap + (str ? S : 0);
    const cx = r.x + r.w / 2, top = r.y + (r.h - H) / 2;
    const it = { op: 'grabado', polys: [], texts: [], images: [] };
    if (asset && asset.kind === 'vector') {
      for (const pl of asset.polys) it.polys.push({ closed: pl.closed, pts: pl.pts.map(([u, v]) => [cx - lw / 2 + u * lw, top + v * lw]) });
    } else if (asset) {
      it.images.push({ href: asset.href, x: cx - lw / 2, y: top, w: lw, h: lh, rot: 0 });
    }
    if (str) it.texts.push({ x: cx, y: top + lh + gap + S * 0.8, size: S, str, rot: 0, anchor: 'middle', font: s.p.grabadoFuente });
    // A la posición de la pieza en el plano; en las tapas se gira 180° para que se lea de frente al armar
    let mtx = mT(px, py);
    if (tg.lid) mtx = mMul(mtx, mR(180, cx, r.y + r.h / 2));
    return transformItems([it], mtx)[0];
  }

  /* ----- Mueble con cajón ----- */
  // El mueble queda abierto al frente; el cajón (caja abierta arriba) entra con holgura y lleva un frente decorativo.
  function drawerModel(s, o) {
    const { t, fw, sep, kerf, fingers } = o;
    let { W, D, H } = o;
    const k = kerf / 2;
    const c = s.p.holguraC && String(s.p.holguraC).trim() ? len(s, 'holguraC') : 1; // holgura por lado (mm)
    if (!Number.isFinite(c) || c < 0) return null;
    const n = Math.max(1, Math.min(8, Math.round(num(s, 'nCaj', 1)) || 1)); // cajones apilados
    if (s.p.medidas === 'interiores') {
      // Medidas interiores = espacio útil dentro de cada cajón
      W += 2 * t + 2 * c + 2 * t; D += 2 * t + c + t;
      H = n * (H + t + 2 * c) + (n - 1) * t + 2 * t;
    }
    const hOpen = (H - 2 * t - (n - 1) * t) / n; // hueco de cada cajón dentro del mueble
    const Wd = W - 2 * t - 2 * c, Hd = hOpen - 2 * c, Dd = D - t - c; // cada cajón (exterior)
    if (![W, D, H, Wd, Hd, Dd].every(Number.isFinite) || Wd <= 3 * t || Hd <= 3 * t || Dd <= 3 * t) return null;
    const rect = (w, h) => [[-k, -k], [w + k, -k], [w + k, h + k], [-k, h + k]];
    const panels = [];
    const add = (q) => { panels.push({ holes: [], ...q }); return panels[panels.length - 1]; };
    // Mueble (sin frente)
    if (fingers) {
      add({ name: 'Mueble atrás', w: W, h: H, place: 'back', pts: panelPoints(W, H, t, fw, ['ranuras', 'dedos', 'ranuras', 'dedos'], kerf, fingerSegs(s, 'W', 'H')) });
      const side = panelPoints(D, H, t, fw, ['ranuras', 'ranuras', 'ranuras', 'plano'], kerf, fingerSegs(s, 'D', 'H'));
      add({ name: 'Mueble lado izq.', w: D, h: H, place: 'left', pts: side });
      add({ name: 'Mueble lado der.', w: D, h: H, place: 'right', pts: side });
      const plate = panelPoints(W, D, t, fw, ['plano', 'dedos', 'dedos', 'dedos'], kerf, fingerSegs(s, 'W', 'D'));
      add({ name: 'Mueble base', w: W, h: D, place: 'bottom', pts: plate });
      add({ name: 'Mueble techo', w: W, h: D, place: 'top', pts: plate });
    } else {
      const hIn = H - 2 * t;
      add({ name: 'Mueble atrás', w: W, h: hIn, place: 'back', pts: rect(W, hIn) });
      add({ name: 'Mueble lado izq.', w: D - t, h: hIn, place: 'left', pts: rect(D - t, hIn),
        axes: { eu: [0, 0, 1], ev: [0, -1, 0], ew: [1, 0, 0], o: [0, t + hIn, 0], out: [0, 0, 0] } });
      add({ name: 'Mueble lado der.', w: D - t, h: hIn, place: 'right', pts: rect(D - t, hIn),
        axes: { eu: [0, 0, 1], ev: [0, -1, 0], ew: [-1, 0, 0], o: [W, t + hIn, 0], out: [0, 0, 0] } });
      add({ name: 'Mueble base', w: W, h: D, place: 'bottom', pts: rect(W, D) });
      add({ name: 'Mueble techo', w: W, h: D, place: 'top', pts: rect(W, D) });
    }
    // Entrepaños entre cajones: con dedos llevan pestañas que entran en ranuras de los lados y del fondo
    const Wi = W - 2 * t, Di = D - t;
    const sideL = panels.find(q => q.name === 'Mueble lado izq.'), sideR = panels.find(q => q.name === 'Mueble lado der.');
    const back = panels.find(q => q.name === 'Mueble atrás');
    const slot = (u0, v0, u1, v1) => [[u0 + k, v0 + k], [u1 - k, v0 + k], [u1 - k, v1 - k], [u0 + k, v1 - k]];
    for (let i = 1; i < n; i++) {
      const yb = t + i * hOpen + (i - 1) * t; // altura (Y) de la cara inferior del entrepaño
      const name = `Entrepaño ${n - i}`;
      const axes = { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], out: [0, 0, 0] };
      if (fingers) {
        const tw = Math.min(fw, Di * 0.25), tb = Math.min(fw, Wi * 0.25);
        const sideTabs = [[Di * 0.25 - tw / 2, Di * 0.25 + tw / 2], [Di * 0.75 - tw / 2, Di * 0.75 + tw / 2]];
        const backTabs = [[Wi * 0.25 - tb / 2, Wi * 0.25 + tb / 2], [Wi * 0.75 - tb / 2, Wi * 0.75 + tb / 2]];
        // Contorno en sentido horario, desplazado +t para que la pestaña izquierda quede en u >= 0
        const pts = [[0, 0], [Wi, 0]];
        for (const [a, b] of sideTabs) pts.push([Wi, a], [Wi + t, a], [Wi + t, b], [Wi, b]);
        pts.push([Wi, Di]);
        for (const [a, b] of [...backTabs].reverse()) pts.push([b, Di], [b, Di + t], [a, Di + t], [a, Di]);
        pts.push([0, Di]);
        for (const [a, b] of [...sideTabs].reverse()) pts.push([0, b], [-t, b], [-t, a], [0, a]);
        add({ name, w: Wi + 2 * t, h: Di + t, pts: kerfOffset(cleanPolygon(pts), k).map(([u, v]) => [u + t, v]), axes: { ...axes, o: [0, yb, 0] } });
        const v0 = H - yb - t, v1 = H - yb;
        for (const [a, b] of sideTabs) { sideL.holes.push(slot(a, v0, b, v1)); sideR.holes.push(slot(a, v0, b, v1)); }
        for (const [a, b] of backTabs) back.holes.push(slot(W - t - b, v0, W - t - a, v1));
      } else {
        add({ name, w: Wi, h: Di, pts: rect(Wi, Di), axes: { ...axes, o: [t, yb, 0] } });
      }
    }
    // Nombre a grabar por cajón ("Hilos | Botones"): el primero va en el cajón de arriba
    const texts = String(s.p.grabadoTexto || '').split('|').map(x => x.trim());
    const engraveFaces = ['auto', 'cajon', 'frente'].includes(s.p.grabadoEn || 'auto');
    const gapF = n > 1 ? 1 : 0, hf = (H - (n - 1) * gapF) / n; // alto de cada frente decorativo
    const allDivs = [];
    for (let j = 0; j < n; j++) {
      const top = n - 1 - j; // 0 = cajón de arriba
      const tag = n > 1 ? ` ${top + 1}` : '';
      // Cajón: apoyado en su piso, centrado a lo ancho, empieza en el frente (Z = 0)
      const x0 = t + c, y0 = t + j * (hOpen + t), z0 = 0;
      const dw = (nm, w, h, pts, axes) => add({ name: `Cajón${tag} ${nm}`, w, h, pts, drawer: true, drawerIndex: top, axes: { ...axes, out: [0, 0, 0] } });
      let base;
      if (fingers) {
        const fb = panelPoints(Wd, Hd, t, fw, ['plano', 'dedos', 'ranuras', 'dedos'], kerf, fingerSegs(s, 'W', 'H'));
        const sd = panelPoints(Dd, Hd, t, fw, ['plano', 'ranuras', 'ranuras', 'ranuras'], kerf, fingerSegs(s, 'D', 'H'));
        dw('frente', Wd, Hd, fb, { eu: [1, 0, 0], ev: [0, -1, 0], ew: [0, 0, 1], o: [x0, y0 + Hd, z0] });
        dw('atrás', Wd, Hd, fb, { eu: [-1, 0, 0], ev: [0, -1, 0], ew: [0, 0, -1], o: [x0 + Wd, y0 + Hd, z0 + Dd] });
        dw('lado izq.', Dd, Hd, sd, { eu: [0, 0, 1], ev: [0, -1, 0], ew: [1, 0, 0], o: [x0, y0 + Hd, z0] });
        dw('lado der.', Dd, Hd, sd, { eu: [0, 0, 1], ev: [0, -1, 0], ew: [-1, 0, 0], o: [x0 + Wd, y0 + Hd, z0] });
        base = dw('base', Wd, Dd, panelPoints(Wd, Dd, t, fw, ['dedos', 'dedos', 'dedos', 'dedos'], kerf, fingerSegs(s, 'W', 'D')), { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [x0, y0, z0] });
      } else {
        const hIn = Hd - t, yTop = y0 + t + hIn;
        dw('frente', Wd, hIn, rect(Wd, hIn), { eu: [1, 0, 0], ev: [0, -1, 0], ew: [0, 0, 1], o: [x0, yTop, z0] });
        dw('atrás', Wd, hIn, rect(Wd, hIn), { eu: [-1, 0, 0], ev: [0, -1, 0], ew: [0, 0, -1], o: [x0 + Wd, yTop, z0 + Dd] });
        dw('lado izq.', Dd - 2 * t, hIn, rect(Dd - 2 * t, hIn), { eu: [0, 0, 1], ev: [0, -1, 0], ew: [1, 0, 0], o: [x0, yTop, z0 + t] });
        dw('lado der.', Dd - 2 * t, hIn, rect(Dd - 2 * t, hIn), { eu: [0, 0, 1], ev: [0, -1, 0], ew: [-1, 0, 0], o: [x0 + Wd, yTop, z0 + t] });
        base = dw('base', Wd, Dd, rect(Wd, Dd), { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [x0, y0, z0] });
      }
      // Frente decorativo: cubre su parte del frente del mueble y se pega al frente del cajón
      const fy = j * (hf + gapF);
      const face = add({ name: `Frente decorativo${tag}`, w: W, h: hf, pts: rect(W, hf), drawer: true, drawerIndex: top, face: true, faceIndex: top,
        axes: { eu: [1, 0, 0], ev: [0, -1, 0], ew: [0, 0, 1], o: [0, fy + hf, -t], out: [0, 0, 0] } });
      if ((s.p.agarre || 'si') === 'si') {
        const R = Math.min(12, W / 8, hf / 5), r = R - k;
        // Si se graba en este frente, el hueco baja para dejar espacio arriba al nombre o logo
        const myText = texts.length > 1 ? (texts[top] || '') : texts[0];
        const engraved = engraveFaces && (myText || s.p.grabadoLogo);
        const cy = engraved ? hf - 2.5 - R : hf / 2; // el frente decorativo no lleva dedos: el hueco puede ir cerca del borde
        if (r > 1) face.holes.push(Array.from({ length: 48 }, (_, i) => [W / 2 + r * Math.cos(i * Math.PI / 24), cy + r * Math.sin(i * Math.PI / 24)]));
      }
      // Divisiones dentro de cada cajón (el cajón no tiene tapa: llegan hasta el borde)
      const divs = boxDividers(s, { W: Wd, D: Dd, t, fw, kerf, innerTop: Hd, fingers }, base, [x0, y0, z0]);
      if (!divs) return null;
      divs.forEach(q => { q.drawer = true; q.drawerIndex = top; if (n > 1) q.name = `Cajón${tag} ${q.name.toLowerCase()}`; });
      panels.push(...divs);
      allDivs.push(...divs);
    }
    // Cubierta de otra madera: lados, atrás, base y techo del mueble, y un panel sobre cada frente decorativo (se desliza con su cajón)
    if (s.p.cubierta === 'si') {
      const cv = s.p.grosorCub && String(s.p.grosorCub).trim() ? len(s, 'grosorCub') : t;
      if (!(cv > 0) || !Number.isFinite(cv)) return null;
      const caras = s.p.cubiertaCaras || 'todas', fL = s.p.cubiertaLargas === 'frente', ex = fL ? cv : 0, sx = fL ? 0 : cv;
      const covers = [];
      const addC = (name, w, h, place, eu, ev, ew, oo, out, extra) => covers.push({ name, w, h, place, holes: [], pts: rect(w, h), th: cv, color: 0xa9743f, ...extra, axes: { eu, ev, ew, o: oo, out } });
      const Lz = D + t; // largo exterior del mueble contando el frente decorativo
      if (caras !== 'frente') {
        addC('Cubierta Atrás', W + 2 * ex, H, 'back', [-1, 0, 0], [0, -1, 0], [0, 0, -1], [W + ex, H, D + cv], [0, 0, 1]);
        addC('Cubierta Lado izq.', Lz + 2 * sx, H, 'left', [0, 0, 1], [0, -1, 0], [1, 0, 0], [-cv, H, -t - sx], [-1, 0, 0]);
        addC('Cubierta Lado der.', Lz + 2 * sx, H, 'right', [0, 0, -1], [0, -1, 0], [-1, 0, 0], [W + cv, H, D + sx], [1, 0, 0]);
        if (caras === 'todas') {
          addC('Cubierta Base', W + 2 * cv, Lz + 2 * cv, 'bottom', [1, 0, 0], [0, 0, 1], [0, 1, 0], [-cv, -cv, -t - cv], [0, -1, 0]);
          addC('Cubierta Techo', W + 2 * cv, Lz + 2 * cv, 'top', [1, 0, 0], [0, 0, 1], [0, -1, 0], [-cv, H + cv, -t - cv], [0, 1, 0]);
        }
      }
      for (const f of panels.filter(q => q.face)) {
        const tg = n > 1 ? ` ${f.faceIndex + 1}` : '';
        addC(`Cubierta frente${tg}`, W + 2 * ex, f.h, 'front', [1, 0, 0], [0, -1, 0], [0, 0, 1], [f.axes.o[0] - ex, f.axes.o[1], -t - cv], [0, 0, -1],
          { drawer: true, drawerIndex: f.drawerIndex });
        const last = covers[covers.length - 1];
        last.holes = f.holes.map(hh => hh.map(([u, v]) => [u + ex, v]));
      }
      panels.push(...covers);
    }
    const layout = [panels];
    return { W, D, H, t, fingers, sep, panels, dividers: [], layout, drawer: { Wd, Hd, Dd, c, n } };
  }

  /* ----- Canasta paramétrica ----- */
  // Laterales en U (con poste del asa), tablillas alrededor de la U con pestañas a ranuras, asa en arco y marco opcional.
  // Plano de cada pieza: u a la derecha, v hacia abajo (mm). 3D: X ancho, Y alto, Z largo (frente en Z = 0).
  function basketModel(s, forView = false) {
    const t = len(s, 't', 3), sep = len(s, 'sep', 5), kerf = forView ? 0 : len(s, 'kerf', 0), k = kerf / 2;
    const W = len(s, 'ancho', 150), H = len(s, 'alto', 110), D = len(s, 'profundo', 220);
    const given = key => s.p[key] && String(s.p[key]).trim();
    const R = Math.max(0, Math.min(given('radio') ? len(s, 'radio') : Math.min(W / 2, H * 0.6), W / 2, H));
    const N = Math.max(2, Math.min(40, Math.round(num(s, 'nTab', 7)) || 7));
    const g = given('sepTab') ? len(s, 'sepTab') : 4;
    const asa = (s.p.asa || 'si') === 'si';
    const hA = given('asaAlto') ? len(s, 'asaAlto') : Math.max(40, H * 0.8);
    const rise = given('asaArco') ? len(s, 'asaArco') : D * 0.18;
    const bw = given('asaAncho') ? len(s, 'asaAncho') : 22;
    const marco = given('marco') ? len(s, 'marco') : Math.max(10, 3 * t);
    if (![t, sep, kerf, W, H, D, R, g, hA, rise, bw, marco].every(Number.isFinite) || t <= 0 || W <= 6 * t || H <= 4 * t || D <= 6 * t) return null;
    // Recorrido de la U (sin el borde de arriba): lado izq. ↓, curva, fondo, curva, lado der. ↑
    const segsU = [
      { L: H - R, at: a => [[0, a], [0, 1]] },
      { L: Math.PI * R / 2, at: a => { const th = Math.PI - a / (R || 1); return [[R + R * Math.cos(th), H - R + R * Math.sin(th)], [Math.sin(th), -Math.cos(th)]]; } },
      { L: W - 2 * R, at: a => [[R + a, H], [1, 0]] },
      { L: Math.PI * R / 2, at: a => { const th = Math.PI / 2 - a / (R || 1); return [[W - R + R * Math.cos(th), H - R + R * Math.sin(th)], [Math.sin(th), -Math.cos(th)]]; } },
      { L: H - R, at: a => [[W, H - R - a], [0, -1]] },
    ];
    const Lp = segsU.reduce((a, q) => a + q.L, 0);
    const pointAt = a => {
      for (const q of segsU) { if (a <= q.L + 1e-9 || q === segsU[segsU.length - 1]) { const [p, tn] = q.at(Math.min(a, q.L)); return { p, tn, n: [tn[1], -tn[0]] }; } a -= q.L; }
    };
    const sw = (Lp - (N - 1) * g) / N; // ancho de cada tablilla
    if (!(sw > 2 * t + 2)) return null;
    const tw = Math.max(Math.min(sw * 0.5, 30), Math.min(sw - 2, 6)); // ancho de la pestaña
    // Contorno de la U (con poste arriba si hay asa), sentido horario en pantalla
    const arcPtsPlan = (cx, cy, r, a0, a1) => arcPts(cx, cy, r, a0, a1).slice(1);
    const wp = Math.max(bw * 0.9, 3 * t + 8), vHead = -(hA - wp / 2);
    const outline = [[0, 0]];
    if (asa) outline.push([W / 2 - wp / 2, 0], [W / 2 - wp / 2, vHead], ...arcPtsPlan(W / 2, vHead, wp / 2, Math.PI, 2 * Math.PI), [W / 2 + wp / 2, 0]);
    outline.push([W, 0], [W, H - R]);
    if (R > 0) outline.push(...arcPtsPlan(W - R, H - R, R, 0, Math.PI / 2));
    outline.push([R, H]);
    if (R > 0) outline.push(...arcPtsPlan(R, H - R, R, Math.PI / 2, Math.PI));
    const outlineU = outline.filter(([x, y]) => y >= 0);
    const grow = (pts, d) => d ? (offsetPolys([{ closed: true, pts }], d)[0] || { pts }).pts : pts;
    const rot = (c, tn, n, a, b) => [[-a, -b], [a, -b], [a, b], [-a, b]].map(([u, v]) => [c[0] + tn[0] * u + n[0] * v, c[1] + tn[1] * u + n[1] * v]);
    const endHoles = [];
    const panels = [];
    const top = [0, 0 - (asa ? hA : 0)];
    const shiftV = asa ? hA : 0; // el plano se corre hacia abajo para que empiece en v = 0
    const sh = pts => pts.map(([u, v]) => [u, v + shiftV]);
    // Tablillas
    for (let i = 0; i < N; i++) {
      const c = i * (sw + g) + sw / 2;
      const { p, tn, n } = pointAt(c);
      const sc = [p[0] + n[0] * t / 2, p[1] + n[1] * t / 2];
      endHoles.push(grow(rot(sc, tn, n, tw / 2, t / 2), -k));
      const a0 = (sw - tw) / 2, b0 = (sw + tw) / 2;
      const pts = kerfOffset([[t, 0], [D - t, 0], [D - t, a0], [D, a0], [D, b0], [D - t, b0], [D - t, sw], [t, sw], [t, b0], [0, b0], [0, a0], [t, a0]], k);
      const p3 = [p[0], H - p[1], 0], ev = [tn[0], -tn[1], 0], ew = [n[0], -n[1], 0];
      panels.push({ name: `Tablilla ${i + 1}`, w: D, h: sw, holes: [], pts,
        axes: { eu: [0, 0, 1], ev, ew, o: [p3[0] - ev[0] * sw / 2, p3[1] - ev[1] * sw / 2, 0], out: [-ew[0], -ew[1], 0] } });
    }
    // Ranura del asa en la cabeza del poste
    const tabH = Math.min(bw * 0.6, wp - 6);
    if (asa) endHoles.push(grow([[W / 2 - t / 2, vHead - tabH / 2], [W / 2 + t / 2, vHead - tabH / 2], [W / 2 + t / 2, vHead + tabH / 2], [W / 2 - t / 2, vHead + tabH / 2]], -k));
    const endPts = sh(grow(outline, k)), holes = endHoles.map(sh);
    const hEnd = H + shiftV;
    panels.push({ name: 'Lateral frente', w: W, h: hEnd, pts: endPts, holes: holes.map(x => x.slice()),
      axes: { eu: [1, 0, 0], ev: [0, -1, 0], ew: [0, 0, 1], o: [0, H + shiftV, 0], out: [0, 0, -1] } });
    panels.push({ name: 'Lateral atrás', w: W, h: hEnd, pts: endPts, holes: holes.map(x => x.slice()),
      axes: { eu: [-1, 0, 0], ev: [0, -1, 0], ew: [0, 0, -1], o: [W, H + shiftV, D], out: [0, 0, 1] } });
    // Marco decorativo: mismo contorno con una ventana (se pega al frente y tapa las ranuras)
    if ((s.p.frente || 'no') === 'si') {
      const win = offsetPolys([{ closed: true, pts: outlineU }], -marco).map(pl => sh(grow(pl.pts, -k)));
      panels.push({ name: 'Marco decorativo', w: W, h: hEnd, pts: endPts, holes: win,
        axes: { eu: [1, 0, 0], ev: [0, -1, 0], ew: [0, 0, 1], o: [0, H + shiftV, -t], out: [0, 0, -1.6] } });
    }
    // Asa en arco: banda curva con pestañas que atraviesan los postes
    if (asa) {
      const Lc = D, c = Lc - 2 * t, r = (c * c / 4 + rise * rise) / (2 * rise || 1), cy = -rise + r;
      const arcY = x => rise > 0 ? cy - Math.sqrt(Math.max(0, r * r - (x - Lc / 2) ** 2)) : 0;
      const n = 40, xs = Array.from({ length: n + 1 }, (_, i) => t + c * i / n);
      const a0 = (bw - tabH) / 2, b0 = (bw + tabH) / 2;
      const pts = [...xs.map(x => [x, arcY(x)]),
        [Lc - t, a0], [Lc, a0], [Lc, b0], [Lc - t, b0], [Lc - t, bw],
        ...xs.slice().reverse().map(x => [x, arcY(x) + bw]),
        [t, bw], [t, b0], [0, b0], [0, a0], [t, a0]];
      const band = grow(cleanPolygon(pts), k).map(([u, v]) => [u, v + rise]);
      const q = { name: 'Asa', w: Lc, h: bw + rise, holes: [], pts: band,
        axes: { eu: [0, 0, 1], ev: [0, -1, 0], ew: [1, 0, 0], o: [W / 2 - t / 2, H + hA - wp / 2 + bw / 2 + rise, 0], out: [0, 1, 0] } };
      // Texto a lo largo del arco (una letra por posición, girada según la curva)
      const str = String(s.p.asaTexto || '').trim();
      if (str) {
        let size = bw * 0.5;
        const chars = [...str], room = (Lc - 4 * t) * 0.95;
        const fnt = s.p.asaFuente;
        let total = chars.reduce((a, ch) => a + measureTextWidth(ch, size, fnt) + size * 0.05, 0);
        if (total > room) { size *= room / total; total = room; } // si no cabe, se achica
        let cur = Lc / 2 - total / 2;
        q.texts = chars.map(ch => {
          const cw = measureTextWidth(ch, size, fnt) + size * 0.05, x = cur + cw / 2;
          cur += cw;
          const dy = arcY(x + 0.5) - arcY(x - 0.5);
          return { x, y: arcY(x) + bw / 2 + size * 0.35 + rise, size, str: ch, rot: Math.atan2(dy, 1) / DEG, anchor: 'middle', font: fnt };
        }).filter(tx => tx.str.trim());
      }
      panels.push(q);
    }
    return { W, D, H: H + (asa ? hA : 0), t, fingers: true, sep, panels, dividers: [], layout: [panels], basket: { sw, N } };
  }

  // Lado para tapa deslizante (con dedos): canto de arriba liso, ranura abierta por el frente
  // y dedos del frente solo en la altura del frente (Hf).
  function slideSidePoints(D, H, t, fw, Hf, mTop, slotH, slotLen, kerf, counts) {
    const segs = (ln, mode, cnt) => {
      let n = cnt || (fw > 0 ? Math.floor(ln / fw) : 1);
      if (!(n >= 1)) n = 1;
      if (n > 999) n = 999;
      if (n % 2 === 0) n--;
      const s = ln / n;
      return Array.from({ length: n }, (_, i) => [i * s, (i + 1) * s, mode === 'dedos' ? (i % 2 ? t : 0) : (i % 2 ? 0 : t)]);
    };
    const back = segs(H, 'ranuras', counts && counts[1]), bottom = segs(D, 'ranuras', counts && counts[0]), front = segs(Hf, 'ranuras', counts && counts[1]);
    const at = (kk, u, o) => kk === 1 ? [D - o, u] : kk === 2 ? [D - u, H - o] : [o, H - u];
    const pts = [[0, 0], [D - back[0][2], 0]];
    const edge = (kk, list, us, ue) => {
      for (const [a0, b0, o] of list) {
        const a = Math.max(a0, us), b = Math.min(b0, ue);
        if (b >= a) pts.push(at(kk, a, o), at(kk, b, o));
      }
    };
    edge(1, back, 0, H - bottom[0][2]);
    edge(2, bottom, back[back.length - 1][2], D - front[0][2]);
    edge(3, front, bottom[bottom.length - 1][2], Hf);
    const vS = mTop + slotH; // = H - Hf
    pts.push([front[front.length - 1][2], vS], [slotLen, vS], [slotLen, mTop], [0, mTop]);
    return kerfOffset(cleanPolygon(pts), (kerf || 0) / 2);
  }

  // Divisiones internas tipo rejilla. Coordenadas 3D: X ancho, Y alto, Z profundo (frente en Z = 0).
  // base: pieza donde van las ranuras de las pestañas; origin: esquina (X, Y, Z) de la caja que las contiene.
  function boxDividers(s, m, base, origin = [0, 0, 0]) {
    const { W, D, t, fw, kerf, innerTop, fingers } = m;
    const [ox, oy, oz] = origin;
    const nx = Math.max(1, Math.min(20, Math.round(num(s, 'divX', 1)) || 1));
    const nz = Math.max(1, Math.min(20, Math.round(num(s, 'divZ', 1)) || 1));
    if (nx === 1 && nz === 1) return [];
    const Wi = W - 2 * t, Di = D - 2 * t, Hi = innerTop - t;
    const hd = s.p.divH && String(s.p.divH).trim() ? Math.min(len(s, 'divH'), Hi) : Hi;
    const cx = (Wi - (nx - 1) * t) / nx, cz = (Di - (nz - 1) * t) / nz;
    if (![hd, cx, cz].every(Number.isFinite) || hd <= t || cx <= t || cz <= t) return null;
    // Posición (relativa al interior) donde empieza cada división
    const xs = Array.from({ length: nx - 1 }, (_, i) => (i + 1) * cx + i * t);
    const zs = Array.from({ length: nz - 1 }, (_, i) => (i + 1) * cz + i * t);
    const k2 = kerf / 2;
    // Una pestaña centrada en cada tramo libre (entre paredes y cruces)
    const tabsFor = (L, cuts, span) => {
      if (!fingers) return [];
      const edges = [0, ...cuts.flatMap(c => [c, c + t]), L];
      const out = [];
      for (let i = 0; i < edges.length; i += 2) {
        const a = edges[i], b = edges[i + 1], seg = b - a, tw = Math.min(fw, seg * 0.4);
        if (tw > t * 0.5) out.push([a + (seg - tw) / 2, a + (seg + tw) / 2]);
      }
      return out;
    };
    const hole = (u0, v0, u1, v1) => [[u0 + k2, v0 + k2], [u1 - k2, v0 + k2], [u1 - k2, v1 - k2], [u0 + k2, v1 - k2]];
    const out = [];
    const mid = cz > 0 && nz > 1; // ¿hay cruces?
    xs.forEach((x, i) => {
      // Paralela a los lados: largo Di, ranuras arriba donde cruzan las divisiones a lo profundo
      const tabs = tabsFor(Di, zs);
      out.push({
        name: `División ancho ${i + 1}`, w: Di, h: hd + (tabs.length ? t : 0), holes: [],
        pts: dividerPoints(Di, hd, t, mid ? zs.map(z => [z, z + t]) : [], [], tabs, kerf),
        axes: { eu: [0, 0, 1], ev: [0, -1, 0], ew: [1, 0, 0], o: [ox + t + x, oy + t + hd, oz + t], out: [0, 1, 0] },
      });
      for (const [a, b] of tabs) base.holes.push(hole(t + x, t + a, t + x + t, t + b));
    });
    zs.forEach((z, i) => {
      // Paralela al frente: largo Wi, ranuras abajo donde cruzan las divisiones a lo ancho
      const tabs = tabsFor(Wi, xs);
      out.push({
        name: `División profundo ${i + 1}`, w: Wi, h: hd + (tabs.length ? t : 0), holes: [],
        pts: dividerPoints(Wi, hd, t, [], nx > 1 ? xs.map(x => [x, x + t]) : [], tabs, kerf),
        axes: { eu: [1, 0, 0], ev: [0, -1, 0], ew: [0, 0, 1], o: [ox + t, oy + t + hd, oz + t + z], out: [0, 1, 0] },
      });
      for (const [a, b] of tabs) base.holes.push(hole(t + a, t + z, t + b, t + z + t));
    });
    return out;
  }

  // Figura básica (sin rotación ni repeticiones)
  function primitive(s) {
    const it = { op: s.op, polys: [], texts: [], images: [] };
    switch (s.type) {
      case 'rect': {
        let x = len(s, 'x'), y = len(s, 'y'), w = len(s, 'w'), h = len(s, 'h');
        if (w < 0) { x += w; w = -w; }
        if (h < 0) { y += h; h = -h; }
        const r = Math.max(0, Math.min(len(s, 'r') || 0, w / 2, h / 2));
        it.polys.push({ closed: true, pts: roundRect(x, y, w, h, r), ...(s.p.relleno ? { fill: s.p.relleno } : {}) });   // «relleno»: solo para la vista 3D (p. ej. fichas de dominó blancas)
        break;
      }
      case 'circle': {
        const cx = len(s, 'x'), cy = len(s, 'y'), r = Math.abs(len(s, 'd')) / 2;
        const n = Math.max(12, segs(r, 2 * Math.PI)), pts = [];
        for (let i = 0; i < n; i++) pts.push([cx + r * Math.cos(i * 2 * Math.PI / n), cy + r * Math.sin(i * 2 * Math.PI / n)]);
        it.polys.push({ closed: true, pts, ...(s.p.relleno ? { fill: s.p.relleno } : {}) });
        break;
      }
      case 'polygon': {
        const cx = len(s, 'x'), cy = len(s, 'y'), r = Math.abs(len(s, 'd')) / 2;
        const n = Math.max(3, Math.min(200, Math.round(num(s, 'n', 6))));
        const star = s.p.forma === 'estrella';
        const inner = r * Math.max(0.05, Math.min(0.95, (num(s, 'profEst', 50) || 50) / 100)); // radio de los huecos entre puntas
        const pts = [];
        for (let i = 0; i < (star ? 2 * n : n); i++) {
          const a = -Math.PI / 2 + i * 2 * Math.PI / (star ? 2 * n : n), rr = star && i % 2 ? inner : r;
          pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
        }
        it.polys.push({ closed: true, pts });
        break;
      }
      case 'line':
        it.polys.push({ closed: false, pts: [[len(s, 'x'), len(s, 'y')], [len(s, 'x2'), len(s, 'y2')]] });
        break;
      case 'text': {
        const x = len(s, 'x'), y = len(s, 'y'), size = Math.abs(len(s, 'tam', 10)), str = String(s.p.texto || ''), rot = num(s, 'rot', 0) || 0;
        // El giro es alrededor del centro del texto (no de su esquina), como en cualquier programa de diseño
        const curva = s.p.curva || 'no';
        if (curva !== 'no' && str && Number.isFinite(x + y + size)) {
          const placed = curvedTextItems(s, x, y, size, str);
          if (placed) { it.texts.push(...placed); break; }
        }
        let ax = x, ay = y;
        if (rot && Number.isFinite(rot)) [ax, ay] = apply(mR(rot, x + Math.max(size * 0.3, measureTextWidth(str, size, s.p.fuente)) / 2, y - size * 0.35), [x, y]);
        it.texts.push({ x: ax, y: ay, size, str, rot, font: s.p.fuente });
        break;
      }
      case 'panel': {
        const x = len(s, 'x'), y = len(s, 'y'), w = Math.abs(len(s, 'w')), h = Math.abs(len(s, 'h'));
        const t = Math.max(0, Math.min(len(s, 't', 3), w / 2, h / 2));
        // "Por cantidad": N dedos en un borde = 2N − 1 segmentos
        const seg = k => 2 * Math.max(1, Math.min(200, Math.round(num(s, k, 3)) || 1)) - 1;
        const counts = s.p.dedoModo === 'cantidad' ? [seg('nH'), seg('nV'), seg('nH'), seg('nV')] : null;
        const pts = panelPoints(w, h, t, len(s, 'dedo', 10), [s.p.top, s.p.right, s.p.bottom, s.p.left], len(s, 'kerf', 0), counts);
        it.polys.push({ closed: true, pts: pts.map(p => [p[0] + x, p[1] + y]) });
        break;
      }
      case 'box':
      case 'taper':
      case 'cone':
      case 'planter':
      case 'basket': {
        const m = modelOf(s, false);
        if (!m) return null;
        // Plano de corte: [frente, atrás] / [lados] / [base, tapa]; las piezas van en filas dentro del ancho de la cama
        const placed = boxPlacement(s, m);
        for (const [q, [px, py]] of placed) {
          const mv = ([u, v]) => [u + px, v + py];
          it.polys.push({ closed: true, pts: q.pts.map(mv), name: q.name });
          for (const hl of q.holes || []) it.polys.push({ closed: true, pts: hl.map(mv) });
          for (const ln of q.lines || []) it.polys.push({ closed: false, pts: ln.map(mv) }); // cortes de la bisagra viva
        }
        const eng = boxEngraving(s, m, placed) || { op: 'grabado', polys: [], texts: [], images: [] };
        // Textos propios de las piezas (p. ej. el texto del asa de la canasta)
        for (const [q, [px, py]] of placed) for (const tx of q.texts || []) eng.texts.push({ ...tx, x: tx.x + px, y: tx.y + py });
        if (eng.polys.length || eng.texts.length || eng.images.length) return [it, eng];
        break;
      }
      case 'import': {
        const a = doc.assets && doc.assets[s.p.asset];
        if (!a) return null;
        const x = len(s, 'x'), y = len(s, 'y'), w = Math.abs(len(s, 'w'));
        const aspect = a.h / a.w;
        const h = s.p.prop === 'no' ? Math.abs(len(s, 'h')) : w * aspect;
        if (![x, y, w, h].every(Number.isFinite) || !w || !h) return null;
        if (a.kind === 'image') {
          it.op = OPS[s.op] ? s.op : 'grabado';
          it.images.push({ href: a.href, x, y, w, h, rot: 0 });
          break;
        }
        // Trazos normalizados (ancho 1): se escalan al tamaño pedido; con "archivo" cada trazo usa su color
        const sy = h / aspect;
        const byOp = new Map();
        for (const pl of a.polys) {
          const op = s.op === 'archivo' ? (pl.op || 'corte') : s.op;
          if (!byOp.has(op)) byOp.set(op, { op, polys: [], texts: [], images: [] });
          byOp.get(op).polys.push({ closed: pl.closed, pts: pl.pts.map(([u, v]) => [x + u * w, y + v * sy]) });
        }
        for (const t of a.texts || []) {
          const op = s.op === 'archivo' ? (t.op || 'grabado') : s.op;
          if (!byOp.has(op)) byOp.set(op, { op, polys: [], texts: [], images: [] });
          byOp.get(op).texts.push({ ...t, x: x + t.x * w, y: y + t.y * sy, size: t.size * w });
        }
        const list = [...byOp.values()];
        return list.length ? list : null;
      }
      case 'hinge':
        it.polys.push(...hingeLines(len(s, 'x'), len(s, 'y'), Math.abs(len(s, 'w')), Math.abs(len(s, 'h')),
          len(s, 'largo', 20), len(s, 'puente', 3), len(s, 'paso', 2)));
        break;
    }
    const ok = it.polys.every(p => p.pts.every(q => Number.isFinite(q[0]) && Number.isFinite(q[1])))
      && it.texts.every(t => [t.x, t.y, t.size, t.rot].every(Number.isFinite));
    return ok ? it : null;
  }

  /* ----- Transformaciones (matriz afín [a b c d e f]) ----- */
  const M_ID = [1, 0, 0, 1, 0, 0];
  const mMul = (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
  const mT = (dx, dy) => [1, 0, 0, 1, dx, dy];
  const mR = (deg, cx, cy) => {
    const a = deg * DEG, c = Math.cos(a), s = Math.sin(a);
    return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
  };
  const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  function transformItems(items, m) {
    if (m === M_ID) return items;
    const dr = Math.atan2(m[1], m[0]) / DEG;
    return items.map(it => ({
      op: it.op,
      polys: it.polys.map(p => ({ ...p, pts: p.pts.map(q => apply(m, q)), ...(p.ref ? { ref: p.ref.map(q => apply(m, q)) } : {}) })),
      texts: it.texts.map(t => { const [x, y] = apply(m, [t.x, t.y]); return { ...t, x, y, rot: t.rot + dr }; }),
      images: (it.images || []).map(g => { const [x, y] = apply(m, [g.x, g.y]); return { ...g, x, y, rot: g.rot + dr }; }),
    }));
  }

  // Esquinas aproximadas del texto (para seleccionar y medir)
  function textCorners(t) {
    const w = Math.max(t.size * 0.3, measureTextWidth(t.str, t.size));
    const x0 = t.anchor === 'middle' ? t.x - w / 2 : t.x;
    const m = mR(t.rot, t.x, t.y);
    return [[x0, t.y - t.size * 0.8], [x0 + w, t.y - t.size * 0.8], [x0 + w, t.y + t.size * 0.2], [x0, t.y + t.size * 0.2]].map(p => apply(m, p));
  }
  function imageCorners(g) {
    const m = mR(g.rot, g.x, g.y);
    return [[g.x, g.y], [g.x + g.w, g.y], [g.x + g.w, g.y + g.h], [g.x, g.y + g.h]].map(p => apply(m, p));
  }
  function bboxOfItems(items) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = ([x, y]) => { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; };
    for (const it of items) {
      for (const p of it.polys) p.pts.forEach(add);
      for (const t of it.texts) textCorners(t).forEach(add);
      for (const g of it.images || []) imageCorners(g).forEach(add);
    }
    return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function unionBox(boxes) {
    boxes = boxes.filter(Boolean);
    if (!boxes.length) return null;
    const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
    return { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) - x, h: Math.max(...boxes.map(b => b.y + b.h)) - y };
  }

  /* ----- Uniones, restas y contornos (Clipper) ----- */
  const SC = 1000; // precisión de 1 µm
  const toC = polys => polys.filter(p => p.closed && p.pts.length >= 3)
    .map(p => p.pts.map(([x, y]) => ({ X: Math.round(x * SC), Y: Math.round(y * SC) })));
  const fromC = paths => paths.filter(p => p.length >= 3).map(p => ({ closed: true, pts: p.map(q => [q.X / SC, q.Y / SC]) }));
  function clip(type, subj, clp = []) {
    const c = new CL.Clipper();
    if (subj.length) c.AddPaths(subj, CL.PolyType.ptSubject, true);
    if (clp.length) c.AddPaths(clp, CL.PolyType.ptClip, true);
    const sol = new CL.Paths();
    c.Execute(type, sol, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero);
    return sol;
  }
  const normalize = paths => clip(CL.ClipType.ctUnion, paths);
  function booleanOp(mode, list) {
    const CT = CL.ClipType;
    if (!list.length) return [];
    if (mode === 'unir') return clip(CT.ctUnion, list.flat());
    if (mode === 'restar') return clip(CT.ctDifference, list[0], normalize(list.slice(1).flat()));
    if (mode === 'excluir') { let x = list[0]; for (const p of list.slice(1)) x = clip(CT.ctXor, x, p); return x; }
    let acc = list[0];
    for (const p of list.slice(1)) acc = clip(CT.ctIntersection, acc, p);
    return acc;
  }
  // Redondea las esquinas salientes (puntas) con radio r: se encoge y se vuelve a agrandar con unión redonda.
  // Lo que sea más delgado que 2·r desaparece.
  function roundPolys(polys, r) {
    const src = normalize(toC(polys));
    if (!src.length || !(r > 0)) return polys;
    const inward = new CL.Paths(), outward = new CL.Paths();
    const c1 = new CL.ClipperOffset(2, 10);
    c1.AddPaths(src, CL.JoinType.jtRound, CL.EndType.etClosedPolygon);
    c1.Execute(inward, -r * SC);
    const c2 = new CL.ClipperOffset(2, 10);
    c2.AddPaths(inward, CL.JoinType.jtRound, CL.EndType.etClosedPolygon);
    c2.Execute(outward, r * SC);
    return fromC(outward);
  }
  function offsetPolys(polys, d) {
    const co = new CL.ClipperOffset(3, 0.25);
    co.AddPaths(normalize(toC(polys)), CL.JoinType.jtMiter, CL.EndType.etClosedPolygon);
    const sol = new CL.Paths();
    co.Execute(sol, d * SC);
    return fromC(sol);
  }

  /* ----- Repeticiones ----- */
  function repMatrices(s, bb) {
    const mode = s.p.rep || 'no';
    if (mode === 'no') return [M_ID];
    const n = Math.max(1, Math.min(500, Math.round(num(s, 'repN', 1)) || 1));
    const out = [];
    if (mode === 'fila' || mode === 'cuadricula') {
      const dx = len(s, 'repDx'), dy = len(s, 'repDy');
      const rows = mode === 'cuadricula' ? Math.max(1, Math.min(500, Math.round(num(s, 'repM', 1)) || 1)) : 1;
      if (![dx, dy].every(Number.isFinite)) return [M_ID];
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < n; i++) {
          if (out.length >= 2000) break;
          out.push(mode === 'fila' ? mT(i * dx, i * dy) : mT(i * dx, j * dy));
        }
      }
    } else if (mode === 'circular') {
      const cx = s.p.repCx ? len(s, 'repCx') : bb.x + bb.w / 2;
      const cy = s.p.repCy ? len(s, 'repCy') : bb.y + bb.h / 2;
      const A = num(s, 'repA', 360);
      if (![cx, cy, A].every(Number.isFinite)) return [M_ID];
      const step = Math.abs(Math.abs(A) - 360) < 1e-9 ? A / n : A / Math.max(1, n - 1);
      for (let i = 0; i < n; i++) out.push(i === 0 ? M_ID : mR(i * step, cx, cy));
    }
    return out.length ? out : [M_ID];
  }

  // Evalúa un objeto (y sus hijos). Devuelve piezas en coordenadas del objeto padre.
  function evalShape(s) {
    let items;
    const desc = new Map();
    if (s.type === 'group') {
      const kids = (s.children || []).filter(k => !k.hidden).map(evalShape).filter(Boolean);
      for (const k of kids) {
        for (const [id, it] of k.desc) desc.set(id, it);
        desc.set(k.id, k.items);
      }
      const mode = s.p.mode || 'grupo';
      if (mode === 'grupo' || !CL) {
        items = kids.flatMap(k => k.items);
      } else {
        const closed = kids.map(k => normalize(toC(k.items.flatMap(it => it.polys)))).filter(p => p.length);
        const pass = kids.flatMap(k => k.items.map(it => ({ op: it.op, polys: it.polys.filter(p => !p.closed), texts: it.texts, images: it.images || [] })))
          .filter(it => it.polys.length || it.texts.length || it.images.length);
        items = [{ op: s.op, polys: fromC(booleanOp(mode, closed)), texts: [], images: [] }, ...pass];
      }
    } else {
      const it = primitive(s);
      if (!it) return null;
      items = (Array.isArray(it) ? it : [it]).map(fontOutlines);
    }
    let rr = s.p.redond ? len(s, 'redond') : 0;
    if (rr > 0 && CL && canOffset(s) && Number.isFinite(rr)) {
      if (s.type === 'polygon' && s.p.forma !== 'estrella') {
        // en un polígono regular, el radio no puede pasar del círculo inscrito
        const n = Math.max(3, Math.min(200, Math.round(num(s, 'n', 6)))), ap = Math.abs(len(s, 'd')) / 2 * Math.cos(Math.PI / n);
        rr = Math.min(rr, ap * 0.999);
      }
      items = items.map(it => ({ ...it, polys: [...roundPolys(it.polys.filter(p => p.closed), rr), ...it.polys.filter(p => !p.closed)] }));
    }
    const off = s.p.off ? len(s, 'off') : 0;
    if (off && CL && canOffset(s) && Number.isFinite(off)) {
      items = items.map(it => ({ ...it, polys: [...offsetPolys(it.polys, off), ...it.polys.filter(p => !p.closed)] }));
    }
    let bb = bboxOfItems(items);
    if (!bb) return { id: s.id, items: [], desc, bbox: null };
    let m = M_ID;
    const rot = s.type === 'text' || s.type === 'line' ? 0 : (num(s, 'rot', 0) || 0);
    if (rot) m = mR(rot, bb.x + bb.w / 2, bb.y + bb.h / 2);
    if (s.type === 'group') {
      const gx = len(s, 'x'), gy = len(s, 'y');
      if (Number.isFinite(gx) && Number.isFinite(gy) && (gx || gy)) m = mMul(mT(gx, gy), m);
    }
    items = transformItems(items, m);
    if (m !== M_ID) for (const [id, it] of desc) desc.set(id, transformItems(it, m));
    items = applyBridges(items, s);
    bb = bboxOfItems(items);
    const copies = repMatrices(s, bb);
    if (copies.length > 1) items = copies.flatMap(c => transformItems(items, c));
    return { id: s.id, items, desc, bbox: bboxOfItems(items) };
  }

  // Puentes: pequeños tramos sin cortar en el contorno de la pieza, para que no se mueva mientras el láser termina
  let bridgeSeq = 0;
  function bridgePieces(P, n, gap, id) {
    const m = P.length, cum = [0];
    for (let i = 0; i < m; i++) cum.push(cum[i] + Math.hypot(P[(i + 1) % m][0] - P[i][0], P[(i + 1) % m][1] - P[i][1]));
    const L = cum[m];
    if (!(L > n * gap * 3)) return null;
    const segAt = c => { let k = 0; while (k < m - 1 && cum[k + 1] < c) k++; return k; };
    const snap = c => { const k = segAt(c), a = cum[k], b = cum[k + 1]; return b - a >= gap * 1.6 ? Math.max(a + gap * 0.8, Math.min(b - gap * 0.8, c)) : c; };
    const centers = Array.from({ length: n }, (_, i) => snap(L * (i + 0.5) / n)).sort((a, b) => a - b);
    for (let i = 1; i < centers.length; i++) if (centers[i] - centers[i - 1] < gap * 1.5) return null;
    const pointAt = s => { s = ((s % L) + L) % L; const k = segAt(s), a = P[k], b = P[(k + 1) % m], t = (s - cum[k]) / ((cum[k + 1] - cum[k]) || 1); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
    const extract = (sa, sb) => {
      const pts = [pointAt(sa)];
      for (let lap = 0; lap < 2; lap++) for (let i = 0; i < m; i++) { const v = cum[i] + lap * L; if (v > sa + 1e-9 && v < sb - 1e-9) pts.push([P[i][0], P[i][1]]); }
      pts.push(pointAt(sb));
      return pts;
    };
    const ref = P.map(q => [q[0], q[1]]), out = [];
    for (let i = 0; i < n; i++) {
      const sa = centers[i] + gap / 2; let sb = centers[(i + 1) % n] - gap / 2; if (i === n - 1) sb += L;
      if (sb - sa > 0.05) out.push({ closed: false, pts: extract(sa, sb), refId: id, ref });
    }
    return out.length ? out : null;
  }
  function applyBridges(items, s) {
    const n = Math.round(num(s, 'puentes', 0) || 0);
    if (!(n > 0) || !Number.isFinite(n)) return items;
    const gap = s.p.puenteAncho && String(s.p.puenteAncho).trim() ? len(s, 'puenteAncho') : 1.5;
    if (!(gap > 0)) return items;
    return items.map(it => {
      if (it.op !== 'corte') return it;
      const closed = it.polys.filter(p => p.closed && p.pts.length >= 3);
      if (!closed.length) return it;
      const outer = closed.reduce((a, b) => shoelace(b.pts) > shoelace(a.pts) ? b : a);
      const pieces = bridgePieces(outer.pts, Math.min(n, 40), gap, ++bridgeSeq);
      return pieces ? { ...it, polys: [...it.polys.filter(p => p !== outer), ...pieces] } : it;
    });
  }

  // Texto sobre una curva: cada letra se coloca (con su giro) sobre un arco o sobre el trazo de otra figura
  let textPathDepth = 0;
  function pathPolyline(id) {
    const sh = byId(id);
    if (!sh || textPathDepth > 2) return null;
    textPathDepth++;
    try {
      const r = evalShape(sh);
      const pl = r && r.items.flatMap(i => i.polys).filter(p => p.pts.length >= 2).sort((a, b) => b.pts.length - a.pts.length)[0];
      if (!pl) return null;
      const pts = pl.closed ? [...pl.pts, pl.pts[0]] : pl.pts;
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      return { pts, cum, total: cum[cum.length - 1] };
    } catch (e) { return null; } finally { textPathDepth--; }
  }
  function curvedTextItems(s, x, y, size, str) {
    const chars = [...str], font = s.p.fuente, track = s.p.espaciado && String(s.p.espaciado).trim() ? len(s, 'espaciado') : 0;
    const wd = chars.map(c => measureTextWidth(c, size, font));
    const total = wd.reduce((a, b) => a + b, 0) + track * (chars.length - 1);
    if (!Number.isFinite(total) || !(total > 0)) return null;
    const out = [], mk = (str1, px, py, rot) => ({ x: px, y: py, size, str: str1, rot, font, anchor: 'middle' });
    let cum = 0;
    if (s.p.curva === 'arriba' || s.p.curva === 'abajo') {
      const R = Math.max(size * 0.8, Math.abs(s.p.radioC && String(s.p.radioC).trim() ? len(s, 'radioC') : 40));
      if (!Number.isFinite(R)) return null;
      const cx = x + total / 2, top = s.p.curva === 'arriba', cy = top ? y + R : y - R;
      chars.forEach((c, i) => {
        const sc = -total / 2 + cum + wd[i] / 2, th = sc / R;
        cum += wd[i] + track;
        if (c.trim() === '') return;
        out.push(top ? mk(c, cx + R * Math.sin(th), cy - R * Math.cos(th), th / DEG) : mk(c, cx + R * Math.sin(th), cy + R * Math.cos(th), -th / DEG));
      });
      return out;
    }
    // sobre el trazo de otra figura
    const path = s.p.trazo && s.p.trazo !== s.id ? pathPolyline(s.p.trazo) : null;
    if (!path || !(path.total > 0)) return null;
    const d0 = s.p.desde && String(s.p.desde).trim() ? len(s, 'desde') : 0, lift = s.p.sepTrazo && String(s.p.sepTrazo).trim() ? len(s, 'sepTrazo') : 0;
    const at = d => {
      let i = 1; while (i < path.cum.length - 1 && path.cum[i] < d) i++;
      const a = path.pts[i - 1], b = path.pts[i], seg = path.cum[i] - path.cum[i - 1] || 1, t = Math.max(0, Math.min(1, (d - path.cum[i - 1]) / seg));
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, ang];
    };
    chars.forEach((c, i) => {
      const sc = d0 + cum + wd[i] / 2;
      cum += wd[i] + track;
      if (c.trim() === '' || sc < 0 || sc + wd[i] / 2 > path.total + 1e-6) return;
      const [px, py, ang] = at(sc);
      out.push(mk(c, px + Math.sin(ang) * lift, py - Math.cos(ang) * lift, ang / DEG));
    });
    return out;
  }

  function evaluateAll() {
    evalVersion++;
    evalCache = new Map(); worldCache = new Map();
    for (const s of doc.shapes) {
      let r = null;
      try { r = evalShape(s); } catch (e) { r = null; }
      if (!r) continue;
      evalCache.set(s.id, r);
      worldCache.set(s.id, r.items);
      for (const [id, it] of r.desc) worldCache.set(id, it);
    }
  }

  const P = (x, y) => `${r4(x)} ${r4(y)}`;
  const pathD = polys => polys.map(p => 'M' + p.pts.map(q => P(q[0], q[1])).join('L') + (p.closed ? 'Z' : '')).join('');

  /* ================= DOM helpers ================= */
  function svgEl(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function h(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const k in attrs) {
      if (k === 'class') e.className = attrs[k];
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
    }
    for (const kid of kids) if (kid !== null && kid !== undefined) e.append(kid);
    return e;
  }
  let msgTimer = 0;
  function msg(text, ms = 4500) {
    const el = $('#stMsg');
    el.textContent = text;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { el.textContent = ''; }, ms);
  }

  /* ================= Lienzo ================= */
  const svg = $('#canvas');
  const stage = $('#stage');
  const layerShapes = $('#layerShapes');
  const layerOverlay = $('#layerOverlay');

  // Color de vista previa de una figura (no cambia el corte ni lo que exportas)
  const COLOR_SWATCHES = ['#e63946', '#f4a261', '#f2c94c', '#2a9d8f', '#2f7d4f', '#3a86c8', '#6a4c93', '#e17ab0', '#8a5a3b', '#1d2a21', '#ffffff'];
  const colorStyle = (c, sel) => c ? `fill:${c};fill-opacity:1;${sel ? '' : `stroke:${c};`}` : null;
  function colorRow(shapes) {
    const cur = shapes.every(x => x.color === shapes[0].color) ? shapes[0].color || '' : '';
    const set = c => { shapes.forEach(x => { if (c) x.color = c; else delete x.color; }); checkpoint(); fullRender(); };
    const sw = h('div', { class: 'v3sw' }, ...COLOR_SWATCHES.map(c => h('button', { class: 'v3swatch' + (cur === c ? ' on' : ''), style: `background:${c}`, title: c, 'aria-label': 'Color ' + c, onclick: () => set(c) })));
    const pick = h('input', { type: 'color', class: 'v3swatch v3swatch-custom', title: 'Otro color…', 'aria-label': 'Otro color', value: cur || '#2f7d4f' });
    pick.onchange = () => set(pick.value);
    sw.append(pick, h('button', { class: 'v3chip', onclick: () => set(null) }, 'Quitar'));
    return h('div', { class: 'prop-col' }, h('label', {}, 'Color (solo para ver cómo queda; no cambia el corte)'), sw);
  }
  function renderItems(items, parent, clsExtra, withHit, color) {
    for (const it of items) {
      const cls = `shape op-${it.op}${clsExtra}`;
      const cst = colorStyle(color, clsExtra.includes('selected'));
      if (it.polys.length) {
        const d = pathD(it.polys);
        svgEl('path', { d, class: cls, style: cst, 'vector-effect': 'non-scaling-stroke', 'fill-rule': 'evenodd' }, parent);
        if (withHit) svgEl('path', { d, class: 'hit' + (it.polys.every(p => !p.closed) ? ' open' : ''), 'vector-effect': 'non-scaling-stroke', 'fill-rule': 'evenodd' }, parent);
      }
      for (const t of it.texts) {
        const el = svgEl('text', {
          x: r4(t.x), y: r4(t.y), 'font-size': r4(t.size), 'font-family': fontCss(t.font), class: cls, style: cst,
          'text-anchor': t.anchor === 'middle' ? 'middle' : null,
          transform: t.rot ? `rotate(${r4(t.rot)} ${r4(t.x)} ${r4(t.y)})` : null, 'vector-effect': 'non-scaling-stroke',
        }, parent);
        el.textContent = t.str;
        if (withHit) svgEl('path', { d: pathD([{ closed: true, pts: textCorners(t) }]), class: 'hit' }, parent);
      }
      for (const g of it.images || []) {
        svgEl('image', {
          href: g.href, x: r4(g.x), y: r4(g.y), width: r4(g.w), height: r4(g.h), preserveAspectRatio: 'none', class: 'engrave-img',
          transform: g.rot ? `rotate(${r4(g.rot)} ${r4(g.x)} ${r4(g.y)})` : null,
        }, parent);
        if (withHit) svgEl('path', { d: pathD([{ closed: true, pts: imageCorners(g) }]), class: 'hit' }, parent);
      }
    }
  }

  function drawCanvas() {
    const W = stage.clientWidth, H = stage.clientHeight;
    const vw = W / view.s, vh = H / view.s;
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${vw} ${vh}`);

    const step = [0.5, 1, 2, 5, 10, 20, 50, 100, 200].find(v => v * view.s >= 8) || 500;
    const major = step * 10;
    const pm = $('#gridMinor'), pM = $('#gridMajor');
    pm.setAttribute('width', step); pm.setAttribute('height', step);
    pm.firstElementChild.setAttribute('d', `M${step} 0L0 0 0 ${step}`);
    pM.setAttribute('width', major); pM.setAttribute('height', major);
    pM.firstElementChild.setAttribute('d', `M${major} 0L0 0 0 ${major}`);
    for (const id of ['#gridA', '#gridB']) {
      const r = $(id);
      r.setAttribute('x', view.x); r.setAttribute('y', view.y);
      r.setAttribute('width', vw); r.setAttribute('height', vh);
    }
    const sh = $('#sheet');
    sh.setAttribute('x', 0); sh.setAttribute('y', 0);
    sh.setAttribute('width', doc.sheet.w); sh.setAttribute('height', doc.sheet.h);
    for (const e of [...sh.parentNode.querySelectorAll('.sheet-extra, .sheet-label')]) e.remove();
    const nSheets = doc.nest && doc.nest.count > 1 ? doc.nest.count : 1;
    for (let k = 1; k < nSheets; k++) {
      const r = sh.cloneNode(false); r.removeAttribute('id'); r.classList.add('sheet-extra');
      r.setAttribute('x', k * (doc.sheet.w + doc.nest.gap));
      sh.parentNode.insertBefore(r, sh.nextSibling);
    }
    const a = 6 / view.s * 2;
    $('#axes').setAttribute('d', `M${-a} 0H${a}M0 ${-a}V${a}`);

    evaluateAll();
    layerShapes.replaceChildren();
    for (const s of doc.shapes) {
      const r = evalCache.get(s.id);
      if (!r || !r.items.length || s.hidden) continue;
      const grp = svgEl('g', { 'data-id': s.id, style: s.locked ? 'pointer-events:none' : null }, layerShapes);
      renderItems(r.items, grp, sel.has(s.id) ? ' selected' : '', true, s.color);
      if (names.on && !v3.open && s.type === 'import' && s.from && s.name) {
        const bb = bboxOfItems(worldCache.get(s.id) || []), lab = s.asm ? s.asm.name : s.name.replace(/^.*· /, '');
        if (bb && lab && bb.w * view.s >= 40 && bb.h * view.s >= 18) {
          const t = svgEl('text', { x: bb.x + bb.w / 2, y: bb.y + bb.h / 2, 'font-size': 12 / view.s, class: 'piece-name' }, grp);
          t.textContent = lab;
        }
      }
      if (names.on && !v3.open && ['box', 'taper', 'basket'].includes(s.type)) {
        let m = null;
        try { m = modelOf(s, true); } catch (e) { m = null; }
        if (m && m.layout) {
          const fs = 12 / view.s;
          for (const [q, [px, py]] of boxPlacement(s, m)) {
            if (!q.name || q.w * view.s < 40 || q.h * view.s < 18) continue;
            const t = svgEl('text', { x: px + q.w / 2, y: py + q.h / 2, 'font-size': fs, class: 'piece-name' }, grp);
            t.textContent = q.name;
          }
        }
      }
    }
    drawOverlay();
    drawRulers();
    $('#zoomLabel').textContent = Math.round(view.s / 3 * 100) + '%';
  }

  /* ----- Puntos (vértices) de cada figura: doble clic los muestra; en dibujos importados y piezas sueltas se arrastran ----- */
  const nodeShow = new Set();       // figuras con los puntos visibles
  const nodeSel = new Set();        // puntos seleccionados: "id|poligono|vertice"
  let nodeHover = null;             // punto o segmento bajo el cursor
  const CONVERTIBLE = new Set(['rect', 'circle', 'polygon', 'line', 'panel', 'hinge']);
  const nkey = (id, pi, vi) => `${id}|${pi}|${vi}`;
  // Vértices de una polilínea: esquinas (giro de más de ~12°), extremos abiertos y los puntos añadidos a mano (marcados con un 3er valor).
  // Las curvas suaves solo marcan sus cuatro extremos.
  function vertexIdx(pl) {
    const pts = pl.pts, n = pts.length, keep = new Set();
    if (n < 2) return [];
    for (let i = 0; i < n; i++) {
      if (pts[i][2]) { keep.add(i); continue; }
      if (!pl.closed && (i === 0 || i === n - 1)) { keep.add(i); continue; }
      const a = pts[(i + n - 1) % n], b = pts[i], c = pts[(i + 1) % n];
      const a1 = Math.atan2(b[1] - a[1], b[0] - a[0]), a2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
      let d = Math.abs(a2 - a1); if (d > Math.PI) d = 2 * Math.PI - d;
      if (d > 0.21) keep.add(i);
    }
    if (!keep.size) for (const f of [p => p[0], p => -p[0], p => p[1], p => -p[1]]) keep.add(pts.reduce((m, p, i) => f(p) > f(pts[m]) ? i : m, 0));
    return [...keep].sort((a, b) => a - b);
  }
  // Cómo se coloca un dibujo importado en el lienzo (rotated = girado o repetido: ahí no se editan puntos)
  function importFrame(s) {
    if (!s || s.type !== 'import') return null;
    const a = doc.assets && doc.assets[s.p.asset];
    if (!a || a.kind !== 'vector') return null;
    // Si la figura está dentro de grupos, se suma el desplazamiento (X/Y) de cada grupo, por ejemplo el que deja «Acomodar».
    // Si algún grupo la gira, la repite o la engrosa, sus puntos no se editan en su sitio.
    let gx = 0, gy = 0, groupFx = false;
    for (let p = parentOf(s.id); p && p.type === 'group'; p = parentOf(p.id)) {
      const px = len(p, 'x'), py = len(p, 'y');
      if (Number.isFinite(px)) gx += px || 0;
      if (Number.isFinite(py)) gy += py || 0;
      if ((num(p, 'rot', 0) || 0) !== 0 || (p.p.rep && p.p.rep !== 'no') || (p.p.off && len(p, 'off')) || (p.p.redond && len(p, 'redond'))) groupFx = true;
    }
    const x = len(s, 'x') + gx, y = len(s, 'y') + gy, w = Math.abs(len(s, 'w')), aspect = a.h / a.w;
    const h = s.p.prop === 'no' ? Math.abs(len(s, 'h')) : w * aspect;
    if (![x, y, w, h].every(Number.isFinite) || !w || !h) return null;
    const rotated = groupFx || (num(s, 'rot', 0) || 0) !== 0 || (s.p.rep && s.p.rep !== 'no');
    return { a, x, y, w, sy: h / aspect, rotated };
  }
  const frameWorld = (fr, q) => [fr.x + q[0] * fr.w, fr.y + q[1] * fr.sy];
  function nodeList(id) {
    const s = byId(id), fr = importFrame(s), out = [];
    if (fr && !fr.rotated) {
      fr.a.polys.forEach((pl, pi) => {
        const cv = fr.a.curves && fr.a.curves[pi];
        if (cv) cv.n.forEach((nd, vi) => { const [x, y] = frameWorld(fr, nd.p); out.push({ x, y, pi, vi, edit: true, curve: true, smooth: !!nd.s, key: nkey(id, pi, vi) }); });
        else vertexIdx(pl).forEach(vi => { const [x, y] = frameWorld(fr, pl.pts[vi]); out.push({ x, y, pi, vi, edit: true, key: nkey(id, pi, vi) }); });
      });
      return out;
    }
    for (const it of worldCache.get(id) || []) for (const pl of it.polys || []) vertexIdx(pl).forEach(i => out.push({ x: pl.pts[i][0], y: pl.pts[i][1] }));
    return out;
  }
  const anyEditable = () => [...sel].some(id => nodeShow.has(id) && importFrame(byId(id)) && !importFrame(byId(id)).rotated);
  function drawNodes() {
    const px = 1 / view.s, hs = 7 * px * (COARSE ? 1.9 : 1);
    for (const id of sel) {
      if (!nodeShow.has(id)) continue;
      const pts = nodeList(id), step = Math.max(1, Math.ceil(pts.length / 2500));
      for (let i = 0; i < pts.length; i += step) {
        const q = pts[i], on = q.key && nodeSel.has(q.key), hov = nodeHover && nodeHover.kind === 'node' && nodeHover.key === q.key, h2 = on ? hs * 1.8 : hov ? hs * 1.35 : hs;
        svgEl('rect', { x: r4(q.x - h2 / 2), y: r4(q.y - h2 / 2), width: r4(h2), height: r4(h2), class: 'node-pt' + (q.edit ? ' edit' : '') + (on ? ' on' : '') + (hov ? ' hov' : ''), 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
      }
    }
    // extremos de los contornos abiertos (por ejemplo después de usar la Tijera): un aro naranja para que se vea el corte
    for (const id of sel) {
      if (!nodeShow.has(id)) continue;
      const fr = importFrame(byId(id));
      if (!fr || fr.rotated) continue;
      fr.a.polys.forEach(pl => {
        if (pl.closed || pl.pts.length < 2) return;
        for (const q of [pl.pts[0], pl.pts[pl.pts.length - 1]]) {
          const [x, y] = frameWorld(fr, q);
          svgEl('circle', { cx: r4(x), cy: r4(y), r: r4(8 * px), class: 'cut-end', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
        }
      });
    }
    // puntos intermedios elegidos (no se ven normalmente): pequeños, para saber qué se va a mover
    for (const id of sel) {
      if (!nodeShow.has(id)) continue;
      for (const q of hiddenSelectedNodes(id)) {
        const h2 = hs * 1.5;
        svgEl('rect', { x: r4(q.x - h2 / 2), y: r4(q.y - h2 / 2), width: r4(h2), height: r4(h2), class: 'node-pt edit on', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
      }
    }
    drawBezHandles();
    if (nodeHover && (nodeHover.kind === 'seg' || nodeHover.kind === 'cseg')) { // "+" para añadir un punto sobre el borde
      const [x, y] = nodeHover.pt, r = 6 * px;
      svgEl('circle', { cx: r4(x), cy: r4(y), r: r4(r), class: 'node-add', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
      svgEl('path', { d: `M${r4(x - r * 0.5)} ${r4(y)}H${r4(x + r * 0.5)}M${r4(x)} ${r4(y - r * 0.5)}V${r4(y + r * 0.5)}`, class: 'node-add-plus', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
    }
    if (drag && drag.mode === 'nmarq') {
      const b = rectFrom(drag.start, drag.cur);
      svgEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h, class: 'marquee', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
    }
  }
  function toggleNodes(id) {
    sel = new Set([id]);
    if (nodeShow.has(id)) { nodeShow.delete(id); nodeSel.clear(); nodeHover = null; scissorsOn = false; svg.style.cursor = ''; msg('Puntos ocultos.'); }
    else {
      nodeShow.add(id);
      const n = nodeList(id), s = byId(id), editable = n.some(q => q.edit);
      msg(`${n.length} puntos en «${(s || {}).name || 'la figura'}». ` + (editable
        ? 'Haz clic en un punto para elegirlo (Shift suma, o arrastra un recuadro) y arrástralo; clic sobre el borde añade un punto; Supr borra los elegidos; flechas los mueven poco a poco (Shift: más); Esc oculta.'
        : (CONVERTIBLE.has(s && s.type) || SEPARABLE.has(s && s.type)) ? 'Si arrastras un punto, la figura se convierte en piezas/dibujo editable (te lo pregunta antes).' : 'Pasa el cursor sobre uno para ver sus coordenadas.'));
    }
    buildInspector(); buildObjects(); drawCanvas();
  }
  // Puntos intermedios (no dibujados normalmente) que están elegidos: se pueden agarrar para moverlos juntos
  function hiddenSelectedNodes(id) {
    const out = [], fr = importFrame(byId(id));
    if (!fr || fr.rotated || !nodeSel.size) return out;
    const vis = new Set(nodeList(id).map(q => q.key));
    for (const k of nodeSel) {
      if (out.length > 3000) break;
      const { id: kid, pi, vi } = nodeParts(k);
      if (kid !== id || vis.has(k)) continue;
      const pl = fr.a.polys[pi], pt = pl && pl.pts[vi];
      if (!pt) continue;
      const [x, y] = frameWorld(fr, pt);
      out.push({ x, y, pi, vi, edit: true, key: k });
    }
    return out;
  }
  function nodeNear(p) {
    let best = null, bd = 10 * hitK / view.s;
    for (const id of sel) {
      if (!nodeShow.has(id)) continue;
      for (const q of [...nodeList(id), ...hiddenSelectedNodes(id)]) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = { ...q, id, kind: 'node' }; } }
    }
    return best;
  }
  // Punto más cercano sobre un borde de un dibujo editable (para añadir un punto)
  function segNear(p) {
    let best = null, bd = 8 * hitK / view.s;
    for (const id of sel) {
      if (!nodeShow.has(id)) continue;
      const fr = importFrame(byId(id));
      if (!fr || fr.rotated) continue;
      fr.a.polys.forEach((pl, pi) => {
        if (fr.a.curves && fr.a.curves[pi]) return;
        const n = pl.pts.length, last = pl.closed ? n : n - 1;
        for (let i = 0; i < last; i++) {
          const A = frameWorld(fr, pl.pts[i]), B = frameWorld(fr, pl.pts[(i + 1) % n]);
          const dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy;
          if (!L2) continue;
          const t = Math.max(0, Math.min(1, ((p.x - A[0]) * dx + (p.y - A[1]) * dy) / L2)), X = A[0] + t * dx, Y = A[1] + t * dy, d = Math.hypot(p.x - X, p.y - Y);
          if (d < bd && t > 0.02 && t < 0.98) { bd = d; best = { kind: 'seg', id, pi, si: i, pt: [X, Y] }; }
        }
      });
    }
    return best;
  }
  // Convierte una figura paramétrica sencilla en un dibujo con puntos editables (en el mismo lugar)
  function convertToEditable(s) {
    const ev = evalCache.get(s.id);
    if (!ev) return null;
    const polys = [], texts = [];
    for (const it of ev.items) { for (const pl of it.polys) polys.push({ closed: pl.closed, pts: pl.pts, op: it.op }); for (const t of it.texts) texts.push({ ...t, op: it.op }); }
    if (!polys.length) return null;
    const o = importObject(s.name || 'Figura', polys, texts), list = listOf(s.id), i = list.indexOf(s);
    if (i < 0) return null;
    o.op = s.op;
    list.splice(i, 1, o);
    nodeShow.delete(s.id); nodeShow.add(o.id); sel = new Set([o.id]);
    return o;
  }
  // Si otras figuras comparten el dibujo, esta recibe su propia copia antes de cambiarlo
  function ownAsset(s) {
    if (allShapes().some(x => x !== s && x.type === 'import' && x.p.asset === s.p.asset)) {
      const nid = 'a' + uid();
      doc.assets[nid] = JSON.parse(JSON.stringify(doc.assets[s.p.asset]));
      s.p.asset = nid;
    }
  }
  const nodeParts = k => { const [id, pi, vi] = k.split('|'); return { id, pi: +pi, vi: +vi }; };
  // Si están elegidos TODOS los puntos visibles de un contorno, se mueve el contorno entero (también los puntos
  // intermedios de las curvas, que no se ven): así la figura se desplaza sin deformarse.
  function wholePolyItems(items) {
    const cnt = new Map(), tot = new Map(), done = new Set(), out = [];
    const visKeys = new Map();
    for (const k of nodeSel) {
      const { id, pi } = nodeParts(k), kk = id + '|' + pi;
      if (!visKeys.has(id)) visKeys.set(id, new Set(nodeList(id).filter(q => q.edit).map(q => q.key)));
      if (visKeys.get(id).has(k)) cnt.set(kk, (cnt.get(kk) || 0) + 1);
    }
    for (const it of items) {
      if (it.curve || it.all) { out.push(it); continue; }
      const kk = it.id + '|' + it.pi;
      if (!tot.has(kk)) tot.set(kk, nodeList(it.id).filter(q => q.pi === it.pi && q.edit).length);
      if ((cnt.get(kk) || 0) >= tot.get(kk) && tot.get(kk) > 0) {
        if (done.has(kk)) continue;
        done.add(kk);
        const fr = importFrame(byId(it.id)), pl = fr && fr.a.polys[it.pi];
        if (pl) out.push({ id: it.id, pi: it.pi, all: true, p0: pl.pts.map(q => q.slice()) }); else out.push(it);
      } else out.push(it);
    }
    return out;
  }
  // Prepara el arrastre de los puntos elegidos (si el punto tocado no estaba elegido, queda como único elegido)
  function startNodeDrag(hit, shift) {
    let s = byId(hit.id);
    if (!hit.edit) {
      if (!s) return null;
      if (SEPARABLE.has(s.type)) {
        // Cajas, macetas, canastas, conos: se separan en piezas sueltas y se edita el punto en la pieza que se tocó
        if (!confirm(`Para mover puntos, «${s.name}» se separa en piezas independientes (la pared, la base, etc.) y deja de cambiar con los parámetros. Deshacer la vuelve atrás. ¿Continuar?`)) return null;
        separateMany([s]);
        const ids = [...sel];
        for (const i of ids) nodeShow.add(i);
        let best = null, bd = Infinity;
        for (const i of ids) for (const q of nodeList(i)) { if (!q.edit) continue; const d = Math.hypot(q.x - hit.x, q.y - hit.y); if (d < bd) { bd = d; best = { ...q, id: i, kind: 'node' }; } }
        return best ? startNodeDrag(best, false) : null;
      }
      if (!CONVERTIBLE.has(s.type)) { msg('Los puntos de esta figura no se pueden mover.'); return null; }
      if (!confirm('Para mover puntos, esta figura se convierte en un dibujo editable y deja de cambiar con los parámetros. Deshacer la vuelve atrás. ¿Continuar?')) return null;
      const o = convertToEditable(s);
      if (!o) return null;
      fullRender();
      const q = nodeList(o.id).reduce((m, c) => !m || Math.hypot(c.x - hit.x, c.y - hit.y) < Math.hypot(m.x - hit.x, m.y - hit.y) ? c : m, null);
      return q ? startNodeDrag({ ...q, id: o.id, kind: 'node' }, false) : null;
    }
    if (shift) { nodeSel.has(hit.key) ? nodeSel.delete(hit.key) : nodeSel.add(hit.key); drawOverlay(); return null; }
    if (!nodeSel.has(hit.key)) { nodeSel.clear(); nodeSel.add(hit.key); }
    const items = [];
    for (const k of nodeSel) {
      const { id, pi, vi } = nodeParts(k), sh = byId(id);
      if (!sh) continue;
      ownAsset(sh);
      const fr = importFrame(sh), pl = fr && fr.a.polys[pi];
      const cvx = fr && fr.a.curves && fr.a.curves[pi];
      if (cvx) { const nd = cvx.n[vi]; if (nd) items.push({ id, pi, vi, curve: true, u: nd.p[0], v: nd.p[1] }); continue; }
      if (!pl || !pl.pts[vi]) continue;
      const p0 = pl.pts[vi];
      const same = pl.pts.map((q, i) => i).filter(i => Math.abs(pl.pts[i][0] - p0[0]) < 1e-9 && Math.abs(pl.pts[i][1] - p0[1]) < 1e-9);
      items.push({ id, pi, same, u: p0[0], v: p0[1] });
    }
    return { mode: 'node', items: wholePolyItems(items), anchor: { x: hit.x, y: hit.y }, start: null, moved: false };
  }
  // dx, dy en mm del lienzo: cada figura los convierte con su propio tamaño, para que todas se muevan lo mismo
  function moveNodeItems(items, dxMM, dyMM) {
    const redo = new Map();
    for (const it of items) {
      const fr = importFrame(byId(it.id));
      if (!fr) continue;
      const du = dxMM / fr.w, dv = dyMM / fr.sy;
      if (it.curve) { fr.a.curves[it.pi].n[it.vi].p = [it.u + du, it.v + dv]; redo.set(it.id + '|' + it.pi, [fr.a, it.pi]); continue; }
      const pl = fr.a.polys[it.pi];
      if (it.all) { it.p0.forEach((q, i) => { if (pl.pts[i]) pl.pts[i] = [q[0] + du, q[1] + dv, ...(q[2] ? [1] : [])]; }); continue; }
      for (const i of it.same) pl.pts[i] = [it.u + du, it.v + dv, ...(pl.pts[i][2] ? [1] : [])];
    }
    for (const [a, pi] of redo.values()) reflat(a, pi);
  }
  function applyNodeDrag(d, p, e) {
    const s0 = byId(d.items[0] && d.items[0].id), fr = importFrame(s0);
    if (!fr) return;
    // Imán suave: el punto se pega a la cuadrícula solo cuando está muy cerca (a ~5 px); si no, se mueve libre y sin saltos
    const soft = v => { const q = snapV(v, e); return Math.abs(q - v) * view.s < 5 ? q : v; };
    const t = { x: soft(d.anchor.x + (p.x - d.start.x)), y: soft(d.anchor.y + (p.y - d.start.y)) };
    moveNodeItems(d.items, t.x - d.anchor.x, t.y - d.anchor.y);
    d.moved = true;
    $('#stCoords').textContent = `Punto  x ${fmt(t.x / unitMM, isInch() ? 3 : 2)} · y ${fmt(t.y / unitMM, isInch() ? 3 : 2)} ${unitLabel()}`;
    if (!d.raf) d.raf = requestAnimationFrame(() => { d.raf = 0; evaluateParams(); drawCanvas(); }); // un redibujado por cuadro
  }
  // Añade un punto sobre un borde y lo deja elegido, listo para arrastrarlo
  function insertNode(seg) {
    const s = byId(seg.id);
    ownAsset(s);
    if (seg.kind === 'cseg') {
      const fr0 = importFrame(s), cv = fr0.a.curves[seg.pi], ni = splitBezSeg(cv, seg.si, seg.t);
      reflat(fr0.a, seg.pi);
      nodeSel.clear(); nodeSel.add(nkey(seg.id, seg.pi, ni));
      evaluateParams(); drawCanvas();
      return { id: seg.id, edit: true, curve: true, x: seg.pt[0], y: seg.pt[1], key: nkey(seg.id, seg.pi, ni) };
    }
    const fr = importFrame(s), pl = fr.a.polys[seg.pi];
    pl.pts.splice(seg.si + 1, 0, [(seg.pt[0] - fr.x) / fr.w, (seg.pt[1] - fr.y) / fr.sy, 1]);
    nodeSel.clear(); nodeSel.add(nkey(seg.id, seg.pi, seg.si + 1));
    evaluateParams(); drawCanvas();
    return { id: seg.id, edit: true, x: seg.pt[0], y: seg.pt[1], key: nkey(seg.id, seg.pi, seg.si + 1) };
  }
  function deleteNodes() {
    if (!nodeSel.size) return false;
    const by = new Map();
    for (const k of nodeSel) { const { id, pi, vi } = nodeParts(k), kk = id + '|' + pi; if (!by.has(kk)) by.set(kk, { id, pi, vs: [] }); by.get(kk).vs.push(vi); }
    let removed = 0, kept = 0, contours = 0;
    const dropPolys = new Map();   // id -> Set(pi): contornos que se borran completos
    for (const { id, pi, vs } of by.values()) {
      const s = byId(id); if (!s) continue;
      ownAsset(s);
      const fr = importFrame(s); if (!fr) continue;
      const pl = fr.a.polys[pi], cv = fr.a.curves && fr.a.curves[pi];
      if (!pl) continue;
      const min = pl.closed ? 3 : 2, vset = new Set(vs);
      // ¿Están elegidos todos los puntos que se ven de este contorno? Entonces se borra el contorno completo.
      const visible = cv ? cv.n.map((_, i) => i) : vertexIdx(pl);
      if (visible.length && visible.every(i => vset.has(i))) {
        if (!dropPolys.has(id)) dropPolys.set(id, new Set());
        dropPolys.get(id).add(pi); contours++; removed += cv ? cv.n.length : pl.pts.length;
        continue;
      }
      if (cv) {
        for (const vi of [...vset].sort((x, y) => y - x)) { if (cv.n.length > min) { cv.n.splice(vi, 1); removed++; } else kept++; }
        reflat(fr.a, pi);
        continue;
      }
      for (const vi of [...vset].sort((x, y) => y - x)) { if (pl.pts.length > min) { pl.pts.splice(vi, 1); removed++; } else kept++; }
    }
    // quitar contornos completos (y la figura si se queda sin nada)
    const gone = [];
    for (const [id, pis] of dropPolys) {
      const s = byId(id), fr = s && importFrame(s); if (!fr) continue;
      const a = fr.a, oldCurves = a.curves || null, keep = [], map = new Map();
      a.polys.forEach((p, i) => { if (!pis.has(i)) { map.set(i, keep.length); keep.push(p); } });
      a.polys = keep;
      if (oldCurves) { a.curves = {}; for (const [k, c] of Object.entries(oldCurves)) if (map.has(+k)) a.curves[map.get(+k)] = c; }
      if (!a.polys.length && !(a.texts && a.texts.length)) gone.push(s);
    }
    for (const s of gone) { const l = listOf(s.id), ix = l.indexOf(s); if (ix >= 0) l.splice(ix, 1); sel.delete(s.id); nodeShow.delete(s.id); }
    nodeSel.clear(); nodeHover = null;
    if (removed) { checkpoint(); fullRender(); }
    msg(removed
      ? (contours ? `${contours} contorno(s) borrado(s) completos` + (gone.length ? ' (la figura se quedó sin nada y se quitó)' : '') + '. ' : '') + (removed - 0) + ' punto(s) borrado(s).' + (kept ? ' Algunos no se borraron: un contorno necesita al menos 3 puntos (2 si es una línea).' : '')
      : 'No se pueden borrar: el contorno necesita al menos 3 puntos (2 si es una línea). Para quitarlo entero, elige todos sus puntos.');
    return true;
  }
  function nudgeNodes(dx, dy) {
    const items = [], seen = new Set();
    for (const k of nodeSel) {
      const { id, pi, vi } = nodeParts(k), sh = byId(id), fr = sh && importFrame(sh);
      if (!fr) continue;
      ownAsset(sh);
      const cvn = fr.a.curves && fr.a.curves[pi];
      if (cvn) { const nd = cvn.n[vi]; if (nd) { const sig = id + '|' + pi + '|c' + vi; if (!seen.has(sig)) { seen.add(sig); items.push({ id, pi, vi, curve: true, u: nd.p[0], v: nd.p[1] }); } } continue; }
      const pl = importFrame(sh).a.polys[pi], p0 = pl && pl.pts[vi];
      if (!p0) continue;
      const same = pl.pts.map((q, i) => i).filter(i => Math.abs(pl.pts[i][0] - p0[0]) < 1e-9 && Math.abs(pl.pts[i][1] - p0[1]) < 1e-9);
      const sig = id + '|' + pi + '|' + same.join(',');
      if (seen.has(sig)) continue;
      seen.add(sig);
      items.push({ id, pi, same, u: p0[0], v: p0[1] });
    }
    if (!items.length) return;
    moveNodeItems(wholePolyItems(items), dx, dy);
    checkpoint(); fullRender();
  }
  // Selecciona los puntos que caen dentro de un recuadro
  let nodeBoxMode = true;           // con los puntos visibles, arrastrar sobre la figura hace un recuadro de puntos
  function selectAllNodes() {
    nodeSel.clear();
    for (const id of sel) {
      if (!nodeShow.has(id)) continue;
      for (const q of nodeList(id)) if (q.edit) nodeSel.add(q.key);
    }
    if (nodeSel.size) msg(`${nodeSel.size} puntos elegidos: arrastra uno para mover todos juntos, sin deformar la figura.`);
    else msg('Esta figura aún no tiene puntos editables: arrastra uno de sus puntos para convertirla en dibujo editable.');
    buildInspector(); drawCanvas();
  }
  function selectNodesIn(b, add) {
    if (!add) nodeSel.clear();
    const inBox = (x, y) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
    for (const id of sel) {
      if (!nodeShow.has(id)) continue;
      for (const q of nodeList(id)) if (q.edit && inBox(q.x, q.y)) nodeSel.add(q.key);
      // También los puntos intermedios de las curvas que no se dibujan: así un recuadro sobre la punta de un mango la estira entera
      const fr = importFrame(byId(id));
      if (!fr || fr.rotated) continue;
      fr.a.polys.forEach((pl, pi) => {
        if (fr.a.curves && fr.a.curves[pi]) return;
        const vis = new Set(vertexIdx(pl));
        pl.pts.forEach((p, vi) => { if (vis.has(vi)) return; const [x, y] = frameWorld(fr, p); if (inBox(x, y)) nodeSel.add(nkey(id, pi, vi)); });
      });
    }
  }
  function updateNodeHover(p) {
    if (!nodeShow.size) { if (nodeHover) { nodeHover = null; drawOverlay(); } return; }
    const n = nodeNear(p), h = n || bezHandleNear(p) && { kind: 'bez' } || segNear(p) || csegNear(p);
    const same = (!h && !nodeHover) || (h && nodeHover && h.kind === nodeHover.kind && (h.kind === 'bez' ? true : h.kind === 'node' ? h.key === nodeHover.key : h.id === nodeHover.id && h.pi === nodeHover.pi && h.si === nodeHover.si && Math.hypot(h.pt[0] - nodeHover.pt[0], h.pt[1] - nodeHover.pt[1]) * view.s < 1));
    nodeHover = h;
    svg.style.cursor = h ? (h.kind === 'seg' || h.kind === 'cseg' ? 'copy' : 'pointer') : '';
    if (!same) drawOverlay();
  }

  /* ================= Reglas, guías e imán a objetos ================= */
  const RULER = 18;
  const rulerTop = $('#rulerTop'), rulerLeft = $('#rulerLeft');
  let guideDrag = null, snapLines = null;
  function niceRulerStep(pxPerUnit) {
    const base = isInch() ? [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 5, 10, 20, 50] : [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
    return base.find(b => b * pxPerUnit >= 64) || base[base.length - 1];
  }
  function drawRulers() {
    if (!rulerTop || !rulerLeft) return;
    const dpr = window.devicePixelRatio || 1, W = stage.clientWidth, H = stage.clientHeight;
    const css = getComputedStyle(document.documentElement), fg = css.getPropertyValue('--muted').trim() || '#667', bg = css.getPropertyValue('--panel').trim() || '#fff', line = css.getPropertyValue('--border').trim() || '#ccd';
    const step = niceRulerStep(view.s * unitMM), minor = isInch() ? step / (step >= 1 ? 5 : 4) : step / 5;
    const draw = (cv, horizontal) => {
      const len2 = horizontal ? W - RULER : H - RULER, thick = RULER;
      cv.width = Math.max(1, Math.round((horizontal ? len2 : thick) * dpr)); cv.height = Math.max(1, Math.round((horizontal ? thick : len2) * dpr));
      cv.style.width = (horizontal ? len2 : thick) + 'px'; cv.style.height = (horizontal ? thick : len2) + 'px';
      const c = cv.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.fillStyle = bg; c.fillRect(0, 0, cv.width, cv.height);
      c.strokeStyle = fg; c.fillStyle = fg; c.lineWidth = 1; c.font = '10px -apple-system, sans-serif';
      const v0 = (horizontal ? view.x : view.y) / unitMM, v1 = v0 + (len2 + RULER) / view.s / unitMM;
      const pos = v => ((v * unitMM) - (horizontal ? view.x : view.y)) * view.s - RULER;
      for (let v = Math.floor(v0 / minor) * minor; v <= v1 + 1e-9; v += minor) {
        const q = pos(v);
        if (q < -1 || q > len2 + 1) continue;
        const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
        c.beginPath();
        if (horizontal) { c.moveTo(q + 0.5, thick); c.lineTo(q + 0.5, thick - (major ? 10 : 4)); } else { c.moveTo(thick, q + 0.5); c.lineTo(thick - (major ? 10 : 4), q + 0.5); }
        c.stroke();
        if (major) {
          const label = fmt(v, isInch() ? 3 : 1);
          if (horizontal) c.fillText(label, q + 3, 9);
          else { c.save(); c.translate(9, q + 3); c.rotate(-Math.PI / 2); c.fillText(label, -c.measureText(label).width - 2, 0); c.restore(); }
        }
      }
      c.strokeStyle = line; c.beginPath();
      if (horizontal) { c.moveTo(0, thick - 0.5); c.lineTo(len2, thick - 0.5); } else { c.moveTo(thick - 0.5, 0); c.lineTo(thick - 0.5, len2); }
      c.stroke();
    };
    draw(rulerTop, true); draw(rulerLeft, false);
  }
  function drawGuides() {
    const gs = doc.guides || [];
    if (!gs.length && !snapLines) return;
    const vw = stage.clientWidth / view.s, vh = stage.clientHeight / view.s;
    for (const g of gs) svgEl('path', { d: g.axis === 'x' ? `M${r4(g.pos)} ${r4(view.y)}V${r4(view.y + vh)}` : `M${r4(view.x)} ${r4(g.pos)}H${r4(view.x + vw)}`, class: 'guide-line', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
    if (snapLines) {
      if (snapLines.x != null) svgEl('path', { d: `M${r4(snapLines.x)} ${r4(view.y)}V${r4(view.y + vh)}`, class: 'snap-line', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
      if (snapLines.y != null) svgEl('path', { d: `M${r4(view.x)} ${r4(snapLines.y)}H${r4(view.x + vw)}`, class: 'snap-line', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
    }
  }
  function guideAt(p) {
    let best = null, bd = 4 / view.s;
    for (const g of doc.guides || []) { const d = Math.abs((g.axis === 'x' ? p.x : p.y) - g.pos); if (d < bd) { bd = d; best = g; } }
    return best;
  }
  // Arrastrar desde una regla crea una guía; arrastrarla de vuelta a la regla la borra
  for (const [el, axis] of [[rulerLeft, 'x'], [rulerTop, 'y']]) {
    if (!el) continue;
    el.addEventListener('pointerdown', e => {
      el.setPointerCapture(e.pointerId);
      const p = toWorld(e), g = { id: uid(), axis, pos: axis === 'x' ? p.x : p.y };
      (doc.guides = doc.guides || []).push(g);
      guideDrag = { g, el };
      drawOverlay();
    });
    el.addEventListener('pointermove', e => {
      if (!guideDrag) return;
      const p = toWorld(e), v = axis === 'x' ? p.x : p.y;
      guideDrag.g.pos = snapOn(e) ? snapV(v, e) : v;
      drawOverlay();
    });
    const up = e => {
      if (!guideDrag) return;
      const r = svg.getBoundingClientRect(), g = guideDrag.g, onRuler = axis === 'x' ? e.clientX - r.left < RULER : e.clientY - r.top < RULER;
      guideDrag = null;
      if (onRuler) doc.guides = doc.guides.filter(x => x !== g);
      checkpoint(); drawOverlay(); buildInspector();
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }
  // Líneas a las que se pega lo que arrastras: guías, bordes, centros de las otras figuras y la hoja
  let guideSnapCache = { sig: '', xs: [], ys: [] };
  function snapCands(exclude) {
    const sig = evalVersion + '|' + [...exclude].sort().join(',') + '|' + (doc.guides || []).map(g => g.axis + g.pos).join(',') + '|' + doc.sheet.w + 'x' + doc.sheet.h;
    if (guideSnapCache.sig === sig) return guideSnapCache;
    const xs = [0, doc.sheet.w / 2, doc.sheet.w], ys = [0, doc.sheet.h / 2, doc.sheet.h];
    for (const g of doc.guides || []) (g.axis === 'x' ? xs : ys).push(g.pos);
    for (const [id, r] of evalCache) {
      const shx = byId(id);
      if (exclude.has(id) || !r.bbox || (shx && shx.hidden)) continue;
      const b = r.bbox;
      xs.push(b.x, b.x + b.w / 2, b.x + b.w); ys.push(b.y, b.y + b.h / 2, b.y + b.h);
    }
    guideSnapCache = { sig, xs, ys };
    return guideSnapCache;
  }
  const nearestLine = (list, v, tol) => { let best = null, bd = tol; for (const l of list) { const d = Math.abs(l - v); if (d < bd) { bd = d; best = l; } } return best; };
  // Mueve la selección: sus bordes y su centro se pegan a las líneas de referencia; si no hay ninguna cerca, a la cuadrícula
  function snapMoveDelta(d, dx, dy, e) {
    snapLines = null;
    if (!snapOn(e)) return [dx, dy];
    const b = d.bbox0, c = snapCands(new Set(sel)), tol = 7 / view.s;
    let rx = null, ry = null;
    if (b) {
      for (const off of [0, b.w / 2, b.w]) { const L = nearestLine(c.xs, b.x + off + dx, tol); if (L !== null && (rx === null || Math.abs(L - (b.x + off + dx)) < Math.abs(rx.L - rx.pos))) rx = { L, pos: b.x + off + dx }; }
      for (const off of [0, b.h / 2, b.h]) { const L = nearestLine(c.ys, b.y + off + dy, tol); if (L !== null && (ry === null || Math.abs(L - (b.y + off + dy)) < Math.abs(ry.L - ry.pos))) ry = { L, pos: b.y + off + dy }; }
    }
    const nx = rx ? dx + (rx.L - rx.pos) : snapV(dx, e), ny = ry ? dy + (ry.L - ry.pos) : snapV(dy, e);
    if (rx || ry) snapLines = { x: rx ? rx.L : null, y: ry ? ry.L : null };
    return [nx, ny];
  }
  function guidesSection() {
    const gs = doc.guides || [];
    const axisSel = h('select', { 'aria-label': 'Tipo de guía' }, h('option', { value: 'x' }, 'Vertical (x)'), h('option', { value: 'y' }, 'Horizontal (y)'));
    const posIn = h('input', { type: 'number', step: 'any', value: '0', 'aria-label': 'Posición de la guía' });
    return h('div', { class: 'guides-box' }, h('div', { class: 'insp-sub' }, 'Guías'),
      h('p', { class: 'tip' }, 'Arrastra desde la regla de arriba o de la izquierda para crear una guía; las figuras se pegan a ellas. Arrástrala de vuelta a la regla para borrarla.'),
      ...gs.map(g => h('div', { class: 'guide-row' }, h('span', {}, `${g.axis === 'x' ? 'Vertical' : 'Horizontal'} · ${fmt(g.pos / unitMM, isInch() ? 3 : 2)} ${unitLabel()}`),
        h('button', { class: 'icon-btn del', 'aria-label': 'Borrar guía', onclick: () => { doc.guides = doc.guides.filter(x => x !== g); checkpoint(); drawOverlay(); buildInspector(); } }, '×'))),
      h('div', { class: 'btn-grid' }, axisSel, posIn),
      h('div', { class: 'btn-grid' },
        h('button', { onclick: () => { const v = parseFloat(posIn.value); if (!Number.isFinite(v)) return; (doc.guides = doc.guides || []).push({ id: uid(), axis: axisSel.value, pos: v * unitMM }); checkpoint(); drawOverlay(); buildInspector(); } }, 'Añadir guía'),
        gs.length ? h('button', { class: 'danger', onclick: () => { doc.guides = []; checkpoint(); drawOverlay(); buildInspector(); } }, 'Borrar todas') : null));
  }

  /* ----- Curvas Bézier: puntos suaves con manijas y herramienta Pluma ----- */
  // Los dibujos importados guardan sus trazos como polilíneas (a.polys). Un trazo curvo guarda además sus nodos
  // en a.curves[indice] = { closed, n: [{ p: [u, v], i: [du, dv] | null, o: [du, dv] | null, s: suave }] } y a.polys se recalcula de ahí.
  const r6 = v => Math.round(v * 1e6) / 1e6;
  function flattenBez(nodes, closed, sc) {
    const n = nodes.length, out = [], segN = closed ? n : n - 1;
    for (let i = 0; i < segN; i++) {
      const A = nodes[i], B = nodes[(i + 1) % n], P0 = A.p, P3 = B.p;
      const c1 = A.o ? [P0[0] + A.o[0], P0[1] + A.o[1]] : P0, c2 = B.i ? [P3[0] + B.i[0], P3[1] + B.i[1]] : P3;
      out.push([P0[0], P0[1]]);
      if (A.o || B.i) {
        const ln = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(6, Math.min(80, Math.ceil(Math.sqrt(Math.max(ln(P0, P3), ln(P0, c1) + ln(c1, c2) + ln(c2, P3)) * sc) * 4)));
        for (let k = 1; k < steps; k++) {
          const t = k / steps, m = 1 - t, a = m * m * m, b = 3 * m * m * t, c = 3 * m * t * t, d = t * t * t;
          out.push([a * P0[0] + b * c1[0] + c * c2[0] + d * P3[0], a * P0[1] + b * c1[1] + c * c2[1] + d * P3[1]]);
        }
      }
    }
    if (!closed && n) out.push([nodes[n - 1].p[0], nodes[n - 1].p[1]]);
    return out;
  }
  const bezAt = (A, B, t) => {
    const P0 = A.p, P3 = B.p, c1 = A.o ? [P0[0] + A.o[0], P0[1] + A.o[1]] : P0, c2 = B.i ? [P3[0] + B.i[0], P3[1] + B.i[1]] : P3, m = 1 - t;
    return [0, 1].map(k => m * m * m * P0[k] + 3 * m * m * t * c1[k] + 3 * m * t * t * c2[k] + t * t * t * P3[k]);
  };
  function reflat(a, pi) {
    const cv = a.curves && a.curves[pi];
    if (cv) a.polys[pi].pts = flattenBez(cv.n, cv.closed, a.realW || 1).map(([u, v]) => [r6(u), r6(v)]);
  }
  // Un trazo normal pasa a curva (cada punto es un nodo con esquina); devuelve null si tiene demasiados puntos
  function toCurve(a, pi) {
    a.curves = a.curves || {};
    if (a.curves[pi]) return a.curves[pi];
    const pl = a.polys[pi];
    let pts = pl.pts.map(q => [q[0], q[1]]);
    if (pl.closed && pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9) pts.pop();
    if (pts.length > 150) return null;
    a.curves[pi] = { closed: !!pl.closed, n: pts.map(p => ({ p, i: null, o: null, s: false })) };
    return a.curves[pi];
  }

  /* ----- Simplificar: cambia los muchos puntos de una curva por pocos nodos con manijas (como xTool) ----- */
  // Ajuste de curvas Bézier por tramos (algoritmo de Schneider), en mm
  function fitBezierRun(P, tol) {
    const n = P.length;
    if (n < 2) return [];
    if (n === 2) return [[P[0], P[0], P[1], P[1]]];
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], add = (a, b) => [a[0] + b[0], a[1] + b[1]], mul = (a, s) => [a[0] * s, a[1] * s];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1], len = a => Math.hypot(a[0], a[1]);
    const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
    const tan = (i, j) => norm(sub(P[j], P[i]));
    const bez = (c, t) => { const m = 1 - t; return [m * m * m * c[0][0] + 3 * m * m * t * c[1][0] + 3 * m * t * t * c[2][0] + t * t * t * c[3][0], m * m * m * c[0][1] + 3 * m * m * t * c[1][1] + 3 * m * t * t * c[2][1] + t * t * t * c[3][1]]; };
    const d1 = (c, t) => { const m = 1 - t; return [3 * m * m * (c[1][0] - c[0][0]) + 6 * m * t * (c[2][0] - c[1][0]) + 3 * t * t * (c[3][0] - c[2][0]), 3 * m * m * (c[1][1] - c[0][1]) + 6 * m * t * (c[2][1] - c[1][1]) + 3 * t * t * (c[3][1] - c[2][1])]; };
    const d2 = (c, t) => { const m = 1 - t; return [6 * m * (c[2][0] - 2 * c[1][0] + c[0][0]) + 6 * t * (c[3][0] - 2 * c[2][0] + c[1][0]), 6 * m * (c[2][1] - 2 * c[1][1] + c[0][1]) + 6 * t * (c[3][1] - 2 * c[2][1] + c[1][1])]; };
    const out = [];
    function chord(i, j) { const u = [0]; for (let k = i + 1; k <= j; k++) u.push(u[u.length - 1] + len(sub(P[k], P[k - 1]))); const L = u[u.length - 1] || 1; return u.map(v => v / L); }
    function gen(i, j, u, t1, t2) {
      const p0 = P[i], p3 = P[j], m = j - i + 1;
      let C00 = 0, C01 = 0, C11 = 0, X0 = 0, X1 = 0;
      for (let k = 0; k < m; k++) {
        const t = u[k], b = 1 - t, b0 = b * b * b, b1 = 3 * b * b * t, b2 = 3 * b * t * t, b3 = t * t * t;
        const A1 = mul(t1, b1), A2 = mul(t2, b2);
        C00 += dot(A1, A1); C01 += dot(A1, A2); C11 += dot(A2, A2);
        const tmp = sub(P[i + k], add(mul(p0, b0 + b1), mul(p3, b2 + b3)));
        X0 += dot(A1, tmp); X1 += dot(A2, tmp);
      }
      const det = C00 * C11 - C01 * C01, seg = len(sub(p3, p0));
      let al1 = 0, al2 = 0;
      if (Math.abs(det) > 1e-12) { al1 = (X0 * C11 - X1 * C01) / det; al2 = (C00 * X1 - C01 * X0) / det; }
      const eps = 1e-6 * seg;
      if (al1 < eps || al2 < eps || !isFinite(al1 + al2)) { al1 = al2 = seg / 3; }
      return [p0, add(p0, mul(t1, al1)), add(p3, mul(t2, al2)), p3];
    }
    function maxErr(i, j, c, u) { let me = 0, sp = Math.floor((j - i + 1) / 2); for (let k = i + 1; k < j; k++) { const e = len(sub(bez(c, u[k - i]), P[k])); if (e >= me) { me = e; sp = k; } } return [me, sp]; }
    function reparam(i, j, c, u) {
      return u.map((t, k) => {
        const q = sub(bez(c, t), P[i + k]), q1 = d1(c, t), q2 = d2(c, t), num = dot(q, q1), den = dot(q1, q1) + dot(q, q2);
        return Math.abs(den) < 1e-12 ? t : Math.max(0, Math.min(1, t - num / den));
      });
    }
    function rec(i, j, t1, t2) {
      if (j - i === 1) { const dd = len(sub(P[j], P[i])) / 3; out.push([P[i], add(P[i], mul(t1, dd)), add(P[j], mul(t2, dd)), P[j]]); return; }
      let u = chord(i, j), c = gen(i, j, u, t1, t2), [e, sp] = maxErr(i, j, c, u);
      if (e < tol) { out.push(c); return; }
      if (e < tol * 16) for (let it = 0; it < 6; it++) { u = reparam(i, j, c, u); c = gen(i, j, u, t1, t2); [e, sp] = maxErr(i, j, c, u); if (e < tol) { out.push(c); return; } }
      sp = Math.max(i + 1, Math.min(j - 1, sp));
      const tc = norm(sub(P[sp - 1], P[sp + 1 > j ? j : sp + 1]));
      rec(i, sp, t1, tc); rec(sp, j, mul(tc, -1), t2);
    }
    rec(0, n - 1, tan(0, 1), tan(n - 1, n - 2));
    return out;
  }
  // Devuelve cuántos nodos quedan (o 0 si no cambió)
  function simplifyPoly(a, pi, fr, tolMM) {
    const pl = a.polys[pi];
    if (!pl || a.curves && a.curves[pi]) return 0;
    let q = pl.pts.map(p => [p[0] * fr.w, p[1] * fr.sy]);
    const closed = !!pl.closed;
    if (closed && q.length > 2 && Math.hypot(q[0][0] - q[q.length - 1][0], q[0][1] - q[q.length - 1][1]) < 1e-6) q.pop();
    // quita puntos repetidos seguidos
    q = q.filter((p, i) => i === 0 || Math.hypot(p[0] - q[i - 1][0], p[1] - q[i - 1][1]) > 1e-6);
    const n = q.length;
    if (n < 4) return 0;
    const turn = i => {
      const A = q[(i + n - 1) % n], B = q[i], C = q[(i + 1) % n];
      let d = Math.abs(Math.atan2(C[1] - B[1], C[0] - B[0]) - Math.atan2(B[1] - A[1], B[0] - A[0])); if (d > Math.PI) d = 2 * Math.PI - d; return d;
    };
    let corners = [];
    for (let i = 0; i < n; i++) { if (!closed && (i === 0 || i === n - 1)) { corners.push(i); continue; } if (turn(i) > 0.5) corners.push(i); }
    let allSmooth = false;
    if (closed && corners.length < 1) { corners = [0, Math.floor(n / 2)]; allSmooth = true; }
    if (closed && corners.length === 1) corners.push((corners[0] + Math.floor(n / 2)) % n);
    corners.sort((x, y) => x - y);
    const runs = [];
    const R = corners.length;
    for (let k = 0; k < (closed ? R : R - 1); k++) {
      const s = corners[k], e = corners[(k + 1) % R], run = [];
      for (let i = s; ; i = (i + 1) % n) { run.push(q[i]); if (i === e && run.length > 1) break; if (run.length > n + 1) break; }
      runs.push(run);
    }
    const segs = [], smoothJoin = [];
    for (const run of runs) {
      const f = fitBezierRun(run, tolMM);
      f.forEach((c, j) => { segs.push(c); smoothJoin.push(j > 0 || allSmooth); });
    }
    if (segs.length >= n - 1 && !closed) return 0;
    // nodos: el inicio de cada tramo; la entrada (i) viene del tramo anterior
    const nodes = segs.map((c, k) => ({ P: c[0], o: c[1], i: null, s: smoothJoin[k] }));
    segs.forEach((c, k) => { const nx = closed ? (k + 1) % segs.length : k + 1; if (nx < nodes.length) nodes[nx].i = c[2]; else nodes.push({ P: c[3], o: null, i: c[2], s: false }); });
    const lineEps = tolMM * 0.2;
    const cv = nodes.map(nd => {
      const rel = (h) => h && Math.hypot(h[0] - nd.P[0], h[1] - nd.P[1]) > lineEps ? [(h[0] - nd.P[0]) / fr.w, (h[1] - nd.P[1]) / fr.sy] : null;
      return { p: [nd.P[0] / fr.w, nd.P[1] / fr.sy], i: rel(nd.i), o: rel(nd.o), s: !!nd.s && (rel(nd.i) || rel(nd.o)) ? true : false };
    });
    a.curves = a.curves || {};
    a.curves[pi] = { closed, n: cv };
    reflat(a, pi);
    return cv.length;
  }
  function simplifySelected() {
    let done = 0, before = 0, after = 0;
    const targets = new Map();   // id -> Set(pi)
    if (nodeSel.size) for (const k of nodeSel) { const { id, pi } = nodeParts(k); if (!targets.has(id)) targets.set(id, new Set()); targets.get(id).add(pi); }
    else for (const id of sel) if (nodeShow.has(id) && importFrame(byId(id))) { const fr = importFrame(byId(id)); targets.set(id, new Set(fr.a.polys.map((_, i) => i))); }
    if (!targets.size) { msg('Muestra los puntos de una figura importada (Ver y editar puntos) para simplificarla.'); return; }
    for (const [id, pis] of targets) {
      const sh = byId(id); if (!sh) continue;
      ownAsset(sh);
      const fr = importFrame(sh); if (!fr || fr.rotated) continue;
      for (const pi of pis) {
        const pl = fr.a.polys[pi]; if (!pl) continue;
        const b = pl.pts.length, nn = simplifyPoly(fr.a, pi, fr, 0.08 * (isInch() ? 1 : 1));
        if (nn) { done++; before += b; after += nn; }
      }
    }
    nodeSel.clear(); nodeHover = null;
    if (done) { checkpoint(); fullRender(); msg(`Simplificado: ${before} puntos pasaron a ${after} nodos con manijas. Arrastra los nodos o sus manijas para editar la curva.`); }
    else msg('No hubo nada que simplificar (ya son curvas o tienen pocos puntos).');
  }


  /* ----- Tijera: corta el contorno en un punto (la figura cerrada se abre; una línea abierta se parte en dos) ----- */
  let scissorsOn = false;
  function cutAtNode(id, pi, vi) {
    const sh0 = byId(id); if (!sh0) return false;
    ownAsset(sh0);
    const fr = importFrame(sh0); if (!fr || fr.rotated) return false;
    const a = fr.a, pl = a.polys[pi], cv = a.curves && a.curves[pi];
    if (!pl) return false;
    const copyN = nd => ({ p: [nd.p[0], nd.p[1]], i: nd.i ? [nd.i[0], nd.i[1]] : null, o: nd.o ? [nd.o[0], nd.o[1]] : null, s: !!nd.s });
    if (cv) {
      const n = cv.n, L = n.length;
      if (vi < 0 || vi >= L) return false;
      if (cv.closed) {
        const rot = n.slice(vi).concat(n.slice(0, vi)).map(copyN);
        const first = copyN(rot[0]); first.i = null; first.s = false;
        const last = copyN(rot[0]); last.o = null; last.s = false;
        rot[0] = first; rot.push(last);
        cv.n = rot; cv.closed = false; pl.closed = false;
      } else {
        if (vi <= 0 || vi >= L - 1) return false;   // en un extremo no hay nada que cortar
        const A = n.slice(0, vi + 1).map(copyN), B = n.slice(vi).map(copyN);
        A[A.length - 1].o = null; A[A.length - 1].s = false;
        B[0].i = null; B[0].s = false;
        cv.n = A;
        const ni = a.polys.length;
        a.polys.push({ ...pl, closed: false, pts: [] });
        a.curves[ni] = { closed: false, n: B };
        reflat(a, ni);
      }
      reflat(a, pi);
      return true;
    }
    const pts = pl.pts.map(q => q.slice());
    if (vi < 0 || vi >= pts.length) return false;
    if (pl.closed) {
      const rot = pts.slice(vi).concat(pts.slice(0, vi));
      rot.push(rot[0].slice());
      pl.pts = rot; pl.closed = false;
    } else {
      if (vi <= 0 || vi >= pts.length - 1) return false;
      pl.pts = pts.slice(0, vi + 1);
      a.polys.push({ ...pl, closed: false, pts: pts.slice(vi) });
    }
    return true;
  }
  // Corta en el punto elegido(s) o en el punto tocado sobre el borde
  function scissorsSelected() {
    if (!nodeSel.size) { msg('Elige primero uno o más puntos (clic o recuadro) y pulsa Tijera; o activa «Tijera» y toca el contorno.'); return; }
    const keys = [...nodeSel].map(nodeParts).sort((x, y) => y.vi - x.vi);   // de atrás hacia adelante para no mover los índices
    let done = 0;
    for (const { id, pi, vi } of keys) if (cutAtNode(id, pi, vi)) done++;
    nodeSel.clear(); nodeHover = null;
    if (done) { checkpoint(); fullRender(); msg(`${done} corte(s). El contorno quedó abierto en ese punto: se puede separar o editar por tramos.`); }
    else msg('No se pudo cortar ahí (en un extremo de una línea abierta no hay nada que cortar).');
  }

  // Suavizar o volver esquina los puntos elegidos
  function smoothSelected(smooth) {
    if (!nodeSel.size) { msg('Elige primero uno o más puntos (clic, o un recuadro).'); return; }
    let done = 0, tooMany = 0;
    for (const k of [...nodeSel]) {
      const { id, pi, vi } = nodeParts(k), sh = byId(id);
      if (!sh) continue;
      ownAsset(sh);
      const fr = importFrame(sh);
      if (!fr) continue;
      const cv = toCurve(fr.a, pi);
      if (!cv) { tooMany++; continue; }
      const n = cv.n, nd = n[vi];
      if (!nd) continue;
      if (smooth) {
        const prev = cv.closed || vi > 0 ? n[(vi - 1 + n.length) % n.length] : null, next = cv.closed || vi < n.length - 1 ? n[(vi + 1) % n.length] : null;
        const dist = (a, b) => Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]);
        const dir = prev && next ? [next.p[0] - prev.p[0], next.p[1] - prev.p[1]] : next ? [next.p[0] - nd.p[0], next.p[1] - nd.p[1]] : prev ? [nd.p[0] - prev.p[0], nd.p[1] - prev.p[1]] : [1, 0];
        const dl = Math.hypot(dir[0], dir[1]) || 1, u = [dir[0] / dl, dir[1] / dl];
        // manijas en la dirección de la curva, de un tercio del largo de cada tramo vecino
        nd.i = prev ? [-u[0] * dist(nd, prev) / 3, -u[1] * dist(nd, prev) / 3] : null;
        nd.o = next ? [u[0] * dist(nd, next) / 3, u[1] * dist(nd, next) / 3] : null;
        nd.s = true;
      } else { nd.i = null; nd.o = null; nd.s = false; }
      reflat(fr.a, pi);
      done++;
    }
    if (done) { checkpoint(); fullRender(); msg(smooth ? 'Punto(s) suavizado(s): arrastra las manijas para curvar.' : 'Punto(s) convertido(s) en punta.'); }
    else if (tooMany) msg('Esta figura tiene demasiados puntos para curvarla punto a punto (más de 150). Usa «Pluma» (N) para dibujar tu propia curva.');
  }
  // Manijas de los nodos elegidos (solo en trazos curvos)
  function bezHandlesOf(id) {
    const out = [], fr = importFrame(byId(id));
    if (!fr || fr.rotated || !fr.a.curves) return out;
    for (const k of nodeSel) {
      const q = nodeParts(k);
      if (q.id !== id) continue;
      const cv = fr.a.curves[q.pi], nd = cv && cv.n[q.vi];
      if (!nd) continue;
      const base = frameWorld(fr, nd.p);
      for (const which of ['i', 'o']) if (nd[which]) { const [x, y] = frameWorld(fr, [nd.p[0] + nd[which][0], nd.p[1] + nd[which][1]]); out.push({ id, pi: q.pi, vi: q.vi, which, x, y, bx: base[0], by: base[1] }); }
    }
    return out;
  }
  function drawBezHandles() {
    const px = 1 / view.s;
    for (const id of sel) {
      if (!nodeShow.has(id)) continue;
      for (const hd of bezHandlesOf(id)) {
        svgEl('path', { d: `M${r4(hd.bx)} ${r4(hd.by)}L${r4(hd.x)} ${r4(hd.y)}`, class: 'bez-line', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
        svgEl('circle', { cx: r4(hd.x), cy: r4(hd.y), r: r4(4.5 * px * (COARSE ? 1.9 : 1)), class: 'bez-handle', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
      }
    }
  }
  function bezHandleNear(p) {
    let best = null, bd = 9 * hitK / view.s;
    for (const id of sel) if (nodeShow.has(id)) for (const hd of bezHandlesOf(id)) { const d = Math.hypot(hd.x - p.x, hd.y - p.y); if (d < bd) { bd = d; best = hd; } }
    return best;
  }
  function startBezDrag(hd) { ownAsset(byId(hd.id)); return { mode: 'bez', hd: { id: hd.id, pi: hd.pi, vi: hd.vi, which: hd.which }, moved: false }; }
  function applyBezDrag(d, p, e) {
    const fr = importFrame(byId(d.hd.id));
    if (!fr) return;
    const cv = fr.a.curves[d.hd.pi], nd = cv.n[d.hd.vi], other = d.hd.which === 'i' ? 'o' : 'i';
    const hv = [(p.x - fr.x) / fr.w - nd.p[0], (p.y - fr.y) / fr.sy - nd.p[1]];
    nd[d.hd.which] = hv;
    if (nd.s && !e.altKey) { // nodo suave: la otra manija queda en línea recta, con su mismo largo
      const L = Math.hypot(hv[0], hv[1]) || 1e-9, lo = nd[other] ? Math.hypot(nd[other][0], nd[other][1]) : L;
      nd[other] = [-hv[0] / L * lo, -hv[1] / L * lo];
    } else if (e.altKey) nd.s = false;
    reflat(fr.a, d.hd.pi);
    d.moved = true;
    if (!d.raf) d.raf = requestAnimationFrame(() => { d.raf = 0; evaluateParams(); drawCanvas(); });
  }
  // Punto más cercano sobre un tramo curvo (para añadir un punto sin cambiar la forma)
  function csegNear(p) {
    let best = null, bd = 8 * hitK / view.s;
    for (const id of sel) {
      if (!nodeShow.has(id)) continue;
      const fr = importFrame(byId(id));
      if (!fr || fr.rotated || !fr.a.curves) continue;
      for (const [pis, cv] of Object.entries(fr.a.curves)) {
        const pi = +pis, n = cv.n, last = cv.closed ? n.length : n.length - 1;
        for (let i = 0; i < last; i++) for (let k = 1; k < 24; k++) {
          const t = k / 24, q = frameWorld(fr, bezAt(n[i], n[(i + 1) % n.length], t)), d = Math.hypot(q[0] - p.x, q[1] - p.y);
          if (d < bd) { bd = d; best = { kind: 'cseg', id, pi, si: i, t, pt: q }; }
        }
      }
    }
    return best;
  }
  function splitBezSeg(cv, i, t) {
    const n = cv.n, A = n[i], B = n[(i + 1) % n.length], P0 = A.p, P3 = B.p;
    const P1 = A.o ? [P0[0] + A.o[0], P0[1] + A.o[1]] : P0, P2 = B.i ? [P3[0] + B.i[0], P3[1] + B.i[1]] : P3;
    const lp = (a, b) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
    const Q0 = lp(P0, P1), Q1 = lp(P1, P2), Q2 = lp(P2, P3), R0 = lp(Q0, Q1), R1 = lp(Q1, Q2), M = lp(R0, R1);
    const straight = !A.o && !B.i;
    A.o = straight ? null : sub(Q0, P0); B.i = straight ? null : sub(Q2, P3);
    n.splice(i + 1, 0, { p: M, i: straight ? null : sub(R0, M), o: straight ? null : sub(R1, M), s: !straight });
    return i + 1;
  }

  // ----- Pluma: clic = punto de esquina, arrastrar = punto suave; clic en el primer punto cierra; Enter o doble clic termina -----
  const pen = { nodes: [], cur: null };
  function penCancel() { pen.nodes = []; pen.cur = null; }
  function penFinish(closed) {
    const nodes = pen.nodes;
    if (nodes.length < 2) { penCancel(); drawOverlay(); return; }
    const pts = flattenBez(nodes, closed, 1);
    const o = importObject(nextName('Curva'), [{ closed, op: 'corte', pts }], []);
    const a = doc.assets[o.p.asset], W = a.realW;
    a.curves = { 0: { closed, n: nodes.map(nd => ({ p: [(nd.p[0] - a.ox) / W, (nd.p[1] - a.oy) / W], i: nd.i ? [nd.i[0] / W, nd.i[1] / W] : null, o: nd.o ? [nd.o[0] / W, nd.o[1] / W] : null, s: !!nd.s })) } };
    reflat(a, 0);
    doc.shapes.push(o);
    penCancel();
    sel = new Set([o.id]); nodeShow.add(o.id); nodeSel.clear();
    setTool('select');
    checkpoint(); fullRender();
    msg('Curva creada. Arrastra los puntos o sus manijas para ajustarla; «Suavizar» y «Punta» están en el panel.');
  }
  function drawPen() {
    if (tool !== 'pen' || !pen.nodes.length) return;
    const px = 1 / view.s, preview = pen.nodes.slice();
    if (pen.cur && !(drag && drag.mode === 'pen')) preview.push({ p: [pen.cur.x, pen.cur.y], i: null, o: null });
    const pts = flattenBez(preview, false, 1);
    svgEl('path', { d: pathD([{ closed: false, pts }]), class: 'preview', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
    pen.nodes.forEach((nd, i) => {
      const hs = 7 * px;
      svgEl('rect', { x: r4(nd.p[0] - hs / 2), y: r4(nd.p[1] - hs / 2), width: r4(hs), height: r4(hs), class: 'node-pt edit' + (i === 0 ? ' on' : ''), 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
      if (i === pen.nodes.length - 1) for (const w of ['i', 'o']) if (nd[w]) {
        const x = nd.p[0] + nd[w][0], y = nd.p[1] + nd[w][1];
        svgEl('path', { d: `M${r4(nd.p[0])} ${r4(nd.p[1])}L${r4(x)} ${r4(y)}`, class: 'bez-line', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
        svgEl('circle', { cx: r4(x), cy: r4(y), r: r4(4 * px), class: 'bez-handle', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
      }
    });
  }
  // Herramientas de curvas en el panel de la figura (cuando se ven sus puntos)
  function nodeToolsSection() {
    return [h('div', { class: 'insp-sub' }, 'Puntos y curvas'),
      h('p', { class: 'tip' }, 'Elige uno o varios puntos: toca, arrastra un recuadro sobre ellos (aunque empieces encima de la figura; el recuadro también toma los puntos de las curvas que no se ven, útil para alargar un mango), o pulsa «Elegir todos». Al arrastrar un punto elegido se mueven todos juntos. «Suavizar» crea manijas para curvar; arrástralas. Alt mientras arrastras una manija rompe la curva en punta.'),
      h('div', { class: 'nudge-pad', role: 'group', 'aria-label': 'Mover los puntos elegidos poco a poco' },
        h('span', { class: 'nudge-label' }, 'Mover los elegidos'),
        ...[['←', -1, 0], ['↑', 0, -1], ['↓', 0, 1], ['→', 1, 0]].map(([t, dx, dy]) => h('button', { class: 'nudge-btn', title: 'Mueve los puntos elegidos un paso (un toque largo no repite)', onclick: () => {
          if (!nodeSel.size) { msg('Elige primero los puntos que quieres mover.'); return; }
          const step = isInch() ? 0.0625 * 25.4 : 1;
          nudgeNodes(dx * step, dy * step);
        } }, t))),
      h('label', { class: 'check' }, (() => { const c = h('input', { type: 'checkbox' }); c.checked = nodeBoxMode; c.addEventListener('change', () => { nodeBoxMode = c.checked; msg(nodeBoxMode ? 'Arrastrar sobre la figura hace un recuadro de puntos.' : 'Arrastrar sobre la figura la mueve entera; el recuadro empieza fuera de ella.'); }); return c; })(), ' Recuadro de puntos aunque empiece sobre la figura'),
      h('div', { class: 'btn-grid' },
        h('button', { class: 'primary', onclick: selectAllNodes, title: 'Elige todos los puntos de la figura (Cmd+A): al arrastrar uno se mueven todos juntos sin deformarla' }, 'Elegir todos los puntos'),
        h('button', { onclick: () => { nodeSel.clear(); buildInspector(); drawCanvas(); }, title: 'Deja de tener puntos elegidos' }, 'Quitar elección'),
        h('button', { class: 'primary', onclick: simplifySelected, title: 'Cambia los muchos puntitos de las curvas por pocos nodos con manijas, como en xTool (de lo elegido, o de toda la figura)' }, 'Simplificar'),
        h('button', { class: 'primary', onclick: () => smoothSelected(true), title: 'Convierte los puntos elegidos en curva suave' }, 'Suavizar'),
        h('button', { onclick: () => smoothSelected(false), title: 'Quita las manijas: el punto vuelve a ser una esquina' }, 'Punta'),
        h('button', { onclick: () => { if (nodeSel.size) deleteNodes(); else msg('Elige primero los puntos que quieres borrar.'); } }, 'Borrar punto'),
        h('button', { title: 'Corta el contorno en los puntos elegidos: la figura cerrada queda abierta', onclick: scissorsSelected }, 'Tijera (en el punto)'),
        h('button', { class: scissorsOn ? 'primary' : '', title: 'Con esto activo, toca un punto o un borde del contorno y se corta ahí', onclick: () => { scissorsOn = !scissorsOn; svg.style.cursor = scissorsOn ? 'crosshair' : ''; msg(scissorsOn ? 'Tijera activa: toca UN punto o borde para cortar (se usa una vez). Esc o este botón la desactivan.' : 'Tijera desactivada.'); buildInspector(); } }, scissorsOn ? 'Tijera activa ✓' : 'Tijera (tocar y cortar)'),
        h('button', { onclick: () => { for (const id of [...sel]) nodeShow.delete(id); nodeSel.clear(); buildInspector(); drawCanvas(); } }, 'Ocultar puntos'))];
  }

  /* ----- Texto en arco: flecha para encorvarlo más o menos arrastrando ----- */
  function textArcInfo(s) {
    if (!s || s.type !== 'text' || !['arriba', 'abajo'].includes(s.p.curva)) return null;
    const str = String(s.p.texto || '');
    if (!str) return null;
    const x = len(s, 'x'), y = len(s, 'y'), size = Math.abs(len(s, 'tam', 10)), track = s.p.espaciado && String(s.p.espaciado).trim() ? len(s, 'espaciado') : 0;
    const chars = [...str], total = chars.reduce((a, c) => a + measureTextWidth(c, size, s.p.fuente), 0) + track * (chars.length - 1);
    const R = Math.max(size * 0.8, Math.abs(s.p.radioC && String(s.p.radioC).trim() ? len(s, 'radioC') : 40));
    if (![x, y, size, total, R].every(Number.isFinite) || !(total > 0)) return null;
    const top = s.p.curva === 'arriba', cx = x + total / 2;
    return { x, y, size, total, R, cx, cy: top ? y + R : y - R, top, arcDeg: Math.min(360, total / R / DEG) };
  }
  // Flechas ↕ en los dos extremos del texto: jálalas hacia abajo (o hacia arriba, si el arco va por abajo) para encorvarlo más
  const ARC_OFF = 0.9; // la flecha queda debajo de la línea base, a esta distancia (en tamaños de letra)
  function arcEnds(a) {
    const th = Math.min(Math.PI, a.total / 2 / a.R), dx = a.R * Math.sin(th), y = a.top ? a.cy - a.R * Math.cos(th) : a.cy + a.R * Math.cos(th);
    return [[a.cx - dx, y], [a.cx + dx, y]];
  }
  function drawArcHandle() {
    if (tool !== 'select' || sel.size !== 1) return;
    const s = byId([...sel][0]), a = textArcInfo(s);
    if (!a) return;
    const px = 1 / view.s;
    arcEnds(a).forEach(([x, y], i) => {
      const g = svgEl('g', { 'data-arc': s.id, class: 'arc-handle', transform: `translate(${r4(x)} ${r4(y + a.size * ARC_OFF)}) scale(${r4(px)})` }, layerOverlay);
      svgEl('circle', { r: 12 }, g);
      svgEl('path', { d: 'M0 -8L-4.5 -2.5H4.5ZM0 8L-4.5 2.5H4.5Z', class: 'arc-arrow' }, g);
    });
  }
  function startArcDrag(id) { return { mode: 'arc', id, moved: false }; }
  // Con el largo del texto fijo (arco) y cuánto baja el extremo, se calcula el radio
  function radiusForDrop(half, drop) {
    if (drop < 0.3) return 2000;
    const g = th => half * (1 - Math.cos(th)) / th;
    if (drop >= g(Math.PI)) return half / Math.PI;
    let lo = 1e-4, hi = Math.PI;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; g(mid) < drop ? lo = mid : hi = mid; }
    return half / ((lo + hi) / 2);
  }
  function applyArcDrag(d, p) {
    const s = byId(d.id), a = textArcInfo(s);
    if (!a) return;
    const target = p.y - a.size * ARC_OFF, drop = a.top ? target - a.y : a.y - target;
    s.p.radioC = fmt(Math.max(a.size * 0.8, Math.min(2000, radiusForDrop(a.total / 2, drop))) / unitMM, isInch() ? 3 : 2);
    d.moved = true;
    if (!d.raf) d.raf = requestAnimationFrame(() => { d.raf = 0; evaluateParams(); drawCanvas(); });
    $('#stCoords').textContent = `Arco de ${fmt(textArcInfo(s).arcDeg, 0)}° · radio ${s.p.radioC} ${unitLabel()}`;
  }
  function bendText(s, factor) {
    const a = textArcInfo(s);
    if (!a) return;
    s.p.radioC = fmt(Math.max(a.size * 0.8, Math.min(2000, a.R * factor)) / unitMM, isInch() ? 3 : 2);
    checkpoint(); fullRender();
  }

  function drawOverlay() {
    layerOverlay.replaceChildren();
    { const pb = $('#penBar'); if (pb) pb.hidden = !(tool === 'pen' && pen.nodes.length); }
    { const nb = $('#nodeBar');
      if (nb) {
        const showing = tool === 'select' && [...sel].some(id => nodeShow.has(id) && importFrame(byId(id)) && !importFrame(byId(id)).rotated);
        nb.hidden = !showing;
        if (showing) {
          const has = nodeSel.size > 0;
          $('#btnNodeDel').hidden = !has; $('#btnNodeCut').hidden = !has; $('#btnNodeClear').hidden = !has;
          $('#btnNodeAll').textContent = has ? 'Elegir todos' : 'Elegir todos los puntos';
          if (has) $('#btnNodeDel').textContent = `Borrar ${nodeSel.size} punto${nodeSel.size > 1 ? 's' : ''}`;
        }
      } }
    drawGuides();
    const pad = 3 / view.s;
    for (const id of sel) {
      const items = worldCache.get(id);
      if (!items) continue;
      const b = bboxOfItems(items);
      if (!b) continue;
      if (!evalCache.has(id)) renderItems(items, svgEl('g', { class: 'child-sel' }, layerOverlay), ' child', false);
      svgEl('rect', { x: b.x - pad, y: b.y - pad, width: b.w + 2 * pad, height: b.h + 2 * pad, class: 'sel-box', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
    }
    drawNodes();
    drawHandles();
    if (drag && drag.mode === 'marquee') {
      const b = rectFrom(drag.start, drag.cur);
      svgEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h, class: 'marquee', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
    }
    if (drag && drag.mode === 'draw') {
      const it = primitive(shapeFromDrag(drag.start, drag.cur, false));
      if (it && it.polys.length) svgEl('path', { d: pathD(it.polys), class: 'preview', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
    }
    drawArcHandle();
    drawPen();
    drawMeasures();
  }

  const rectFrom = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });

  /* ================= Medir (como la regla de xTool) ================= */
  // Dos modos: entre dos puntos (se pega a esquinas, centros, puntos medios y bordes) y "ranura o contorno"
  // (un clic mide el ancho y alto reales de la figura, aunque esté girada). Las medidas se quedan en el diseño.
  let evalVersion = 0;
  let measureMode = 'two';
  const meas = { a: null, cur: null, snap: null, hover: null };
  const snapCache = { version: -1, polys: [], centers: [] };

  function circleOf(pts) {
    if (pts.length < 12) return null;
    const c = pts.reduce((a, q) => [a[0] + q[0] / pts.length, a[1] + q[1] / pts.length], [0, 0]);
    const rs = pts.map(q => Math.hypot(q[0] - c[0], q[1] - c[1])), mean = rs.reduce((a, b) => a + b, 0) / rs.length;
    return mean > 0 && (Math.max(...rs) - Math.min(...rs)) / mean < 0.012 ? { c, r: mean } : null;
  }
  function snapData() {
    if (snapCache.version === evalVersion) return snapCache;
    const polys = [], centers = [];
    for (const r of evalCache.values()) for (const it of r.items) for (const pl of it.polys) {
      polys.push(pl);
      if (pl.closed) { const ci = circleOf(pl.pts); if (ci) centers.push(ci.c); }
    }
    Object.assign(snapCache, { version: evalVersion, polys, centers });
    return snapCache;
  }
  function snapAt(p, tol) {
    const { polys, centers } = snapData();
    let bd = tol, bp = null;
    for (const pl of polys) for (const q of pl.pts) { const d = Math.hypot(q[0] - p.x, q[1] - p.y); if (d < bd) { bd = d; bp = q; } }
    if (bp) return { pt: bp, kind: 'esquina' };
    for (const c of centers) { const d = Math.hypot(c[0] - p.x, c[1] - p.y); if (d < bd) { bd = d; bp = c; } }
    if (bp) return { pt: bp, kind: 'centro' };
    let md = tol * 0.9, mp = null, ed = tol, ep = null;
    for (const pl of polys) {
      const pts = pl.pts, n = pts.length, last = pl.closed ? n : n - 1;
      for (let i = 0; i < last; i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dm = Math.hypot(mx - p.x, my - p.y);
        if (dm < md) { md = dm; mp = [mx, my]; }
        const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
        if (!l2) continue;
        const t = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / l2)), qx = a[0] + dx * t, qy = a[1] + dy * t, de = Math.hypot(qx - p.x, qy - p.y);
        if (de < ed) { ed = de; ep = [qx, qy]; }
      }
    }
    if (mp) return { pt: mp, kind: 'medio' };
    if (ep) return { pt: ep, kind: 'borde' };
    return null;
  }
  function measurePoint(e, p) {
    if (e.shiftKey && meas.a) { // Shift: recto (horizontal o vertical)
      return { pt: Math.abs(p.x - meas.a[0]) >= Math.abs(p.y - meas.a[1]) ? [p.x, meas.a[1]] : [meas.a[0], p.y], kind: 'recto' };
    }
    if (e.altKey) return { pt: [p.x, p.y], kind: '' };
    return snapAt(p, 10 / view.s) || { pt: [p.x, p.y], kind: '' };
  }
  // Contorno cerrado más pequeño que contiene el punto (una ranura, un agujero o la pieza completa)
  function contourAt(p) {
    let best = null, ba = Infinity;
    for (const pl of snapData().polys) {
      if (!pl.closed || pl.pts.length < 3) continue;
      const b = polyBox(pl.pts);
      if (p.x < b[0] || p.x > b[2] || p.y < b[1] || p.y > b[3]) continue;
      const a = (b[2] - b[0]) * (b[3] - b[1]);
      if (a < ba && inPoly([p.x, p.y], pl.pts)) { best = pl; ba = a; }
    }
    return best;
  }
  // Rectángulo mínimo que contiene la figura (mide bien aunque esté girada)
  function minRect(pts) {
    const P = pts.map(q => [q[0], q[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = P.length - 1; i >= 0; i--) { const q = P[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    const hull = lo.slice(0, -1).concat(up.slice(0, -1));
    let best = null;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i], b = hull[(i + 1) % hull.length], ang = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(ang), sn = Math.sin(ang);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const q of hull) { const u = q[0] * c + q[1] * sn, v = -q[0] * sn + q[1] * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      const area = (u1 - u0) * (v1 - v0);
      if (!best || area < best.area) best = { area, ang, u0, u1, v0, v1 };
    }
    if (!best) return null;
    const c = Math.cos(best.ang), sn = Math.sin(best.ang), back = (u, v) => [u * c - v * sn, u * sn + v * c];
    return { w: best.u1 - best.u0, h: best.v1 - best.v0, corners: [back(best.u0, best.v0), back(best.u1, best.v0), back(best.u1, best.v1), back(best.u0, best.v1)] };
  }
  function contourInfo(pl) {
    const ci = pl.closed ? circleOf(pl.pts) : null;
    if (ci) return { circle: true, c: ci.c, d: 2 * ci.r };
    const r = minRect(pl.pts);
    return r ? { circle: false, w: Math.min(r.w, r.h), h: Math.max(r.w, r.h), corners: r.corners } : null;
  }

  const vTxt = v => `${fmt(v / unitMM, isInch() ? 3 : 2)} ${unitLabel()}`;                    // en la unidad del diseño
  const vAlt = v => isInch() ? `${fmt(v, 2)} mm` : `${fmt(v / 25.4, 3)} in`;                  // en la otra unidad
  // Texto de cada medida (para el lienzo y la lista)
  function measureText(m) {
    if (m.kind === 'dos') {
      const dx = m.b[0] - m.a[0], dy = m.b[1] - m.a[1], L = Math.hypot(dx, dy);
      return { main: vTxt(L), alt: vAlt(L), detail: `Δx ${vTxt(Math.abs(dx))} · Δy ${vTxt(Math.abs(dy))} · ${fmt(Math.atan2(-dy, dx) / DEG, 1)}°` };
    }
    const pl = contourAt({ x: m.p[0], y: m.p[1] }), info = pl && contourInfo(pl);
    if (!info) return { main: 'sin contorno', alt: '', detail: 'Ya no hay una figura en ese punto.' };
    return info.circle
      ? { main: `Ø ${vTxt(info.d)}`, alt: `Ø ${vAlt(info.d)}`, detail: 'Diámetro del círculo' }
      : { main: `${fmt(info.w / unitMM, isInch() ? 3 : 2)} × ${vTxt(info.h)}`, alt: `${isInch() ? fmt(info.w, 2) : fmt(info.w / 25.4, 3)} × ${vAlt(info.h)}`, detail: 'Ancho × largo del contorno (se actualiza si cambias las medidas)' };
  }

  function drawLabel(parent, x, y, main, alt, rot = 0) {
    const px = 1 / view.s, fs = 12 * px;
    const t = svgEl('text', { x: 0, y: 0, 'font-size': fs, 'text-anchor': 'middle', class: 'meas-label', style: `stroke-width:${r4(3 * px)}px`, transform: `translate(${r4(x)} ${r4(y)}) rotate(${r4(rot)})` }, parent);
    svgEl('tspan', { x: 0 }, t).textContent = main;
    if (alt) { const b = svgEl('tspan', { x: 0, dy: fs * 1.2, class: 'meas-sub', 'font-size': fs * 0.85 }, t); b.textContent = alt; }
  }
  function drawMeasure(m, parent, preview) {
    const px = 1 / view.s, cls = 'meas-line' + (preview ? ' dash' : '');
    if (m.kind === 'dos') {
      const [ax, ay] = m.a, [bx, by] = m.b, dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
      svgEl('path', { d: `M${r4(ax)} ${r4(ay)}L${r4(bx)} ${r4(by)}`, class: cls, 'vector-effect': 'non-scaling-stroke' }, parent);
      for (const [x, y] of [m.a, m.b]) svgEl('circle', { cx: r4(x), cy: r4(y), r: 3 * px, class: 'meas-dot' }, parent);
      if (L < 1e-6) return;
      const ux = dx / L, uy = dy / L; let nx = -uy, ny = ux;
      if (ny > 0) { nx = -nx; ny = -ny; }                   // la etiqueta queda por encima de la línea
      const tk = 6 * px;
      for (const [x, y] of [m.a, m.b]) svgEl('path', { d: `M${r4(x - uy * tk)} ${r4(y + ux * tk)}L${r4(x + uy * tk)} ${r4(y - ux * tk)}`, class: 'meas-line', 'vector-effect': 'non-scaling-stroke' }, parent);
      let ang = Math.atan2(dy, dx) / DEG; if (ang > 90 || ang < -90) ang += 180;
      const mt = measureText(m);
      drawLabel(parent, (ax + bx) / 2 + nx * 24 * px, (ay + by) / 2 + ny * 24 * px, mt.main, mt.alt, ang);
      return;
    }
    const pl = contourAt({ x: m.p[0], y: m.p[1] });
    const info = pl && contourInfo(pl);
    if (!info) return;
    const mt = measureText(m);
    if (info.circle) {
      svgEl('circle', { cx: r4(info.c[0]), cy: r4(info.c[1]), r: r4(info.d / 2), class: cls, 'vector-effect': 'non-scaling-stroke' }, parent);
      svgEl('path', { d: `M${r4(info.c[0] - info.d / 2)} ${r4(info.c[1])}L${r4(info.c[0] + info.d / 2)} ${r4(info.c[1])}`, class: 'meas-line', 'vector-effect': 'non-scaling-stroke' }, parent);
      drawLabel(parent, info.c[0], info.c[1] - info.d / 2 - 16 * px, mt.main, mt.alt);
    } else {
      svgEl('path', { d: pathD([{ closed: true, pts: info.corners }]), class: cls, 'vector-effect': 'non-scaling-stroke' }, parent);
      const top = Math.min(...info.corners.map(q => q[1])), cx = info.corners.reduce((a, q) => a + q[0] / 4, 0);
      drawLabel(parent, cx, top - 16 * px, mt.main, mt.alt);
    }
  }
  function drawMeasures() {
    const g = svgEl('g', { class: 'measures' }, layerOverlay);
    for (const m of doc.measures || []) drawMeasure(m, g, false);
    if (tool !== 'measure') return;
    if (measureMode === 'two' && meas.cur) {
      if (meas.a) drawMeasure({ kind: 'dos', a: meas.a, b: meas.cur }, g, true);
      const px = 1 / view.s;
      svgEl('circle', { cx: r4(meas.cur[0]), cy: r4(meas.cur[1]), r: 7 * px, class: 'meas-snap' }, g);
      svgEl('path', { d: `M${r4(meas.cur[0] - 11 * px)} ${r4(meas.cur[1])}L${r4(meas.cur[0] + 11 * px)} ${r4(meas.cur[1])}M${r4(meas.cur[0])} ${r4(meas.cur[1] - 11 * px)}L${r4(meas.cur[0])} ${r4(meas.cur[1] + 11 * px)}`, class: 'meas-line' }, g);
      if (meas.snap && meas.snap.kind) {
        const t = svgEl('text', { x: r4(meas.cur[0] + 10 * px), y: r4(meas.cur[1] - 10 * px), 'font-size': 11 * px, class: 'meas-label meas-sub', style: `stroke-width:${r4(3 * px)}px` }, g);
        t.textContent = meas.snap.kind;
      }
    } else if (measureMode === 'shape' && meas.hover) {
      const info = contourInfo(meas.hover);
      if (info) drawMeasure({ kind: 'forma', p: meas.cur }, g, true);
    }
  }
  function measureMove(e, p) {
    if (measureMode === 'shape') { meas.cur = [p.x, p.y]; meas.hover = contourAt(p); }
    else { const sp = measurePoint(e, p); meas.cur = sp.pt; meas.snap = sp; }
    drawOverlay();
  }
  function measureClick(e, p) {
    if (measureMode === 'shape') {
      if (!contourAt(p)) { msg('Haz clic dentro de una ranura, un agujero o una pieza.'); return; }
      addMeasure({ kind: 'forma', p: [p.x, p.y] });
    } else {
      const sp = measurePoint(e, p);
      if (!meas.a) { meas.a = sp.pt; msg('Ahora haz clic en el segundo punto (Shift = recto, Alt = sin imán, Esc = cancelar).'); drawOverlay(); }
      else { const a = meas.a; meas.a = null; addMeasure({ kind: 'dos', a, b: sp.pt }); }
    }
  }
  function addMeasure(m) {
    doc.measures = doc.measures || [];
    doc.measures.push({ id: uid(), ...m });
    checkpoint(); fullRender();
    const mt = measureText(m);
    msg(`Medida: ${mt.main} (${mt.alt || mt.detail})`);
  }
  function setMeasureMode(mode) {
    measureMode = mode; meas.a = null; meas.hover = null;
    $('#btnMeasTwo').classList.toggle('active', mode === 'two');
    $('#btnMeasShape').classList.toggle('active', mode === 'shape');
    drawOverlay();
  }
  function buildMeasures() {
    const ul = $('#measureList');
    if (!ul) return;
    ul.replaceChildren();
    const list = doc.measures || [];
    if (!list.length) { ul.append(h('li', { class: 'empty' }, 'Aún no hay medidas. Usa la herramienta Medir (M) y haz clic en una ranura o entre dos puntos.')); return; }
    list.forEach((m, i) => {
      const mt = measureText(m);
      ul.append(h('li', { title: mt.detail }, h('span', { class: 'meas-item' }, h('strong', {}, `${i + 1} · ${mt.main}`), h('span', { class: 'meas-det' }, `${mt.alt}${mt.alt ? ' · ' : ''}${mt.detail}`)),
        h('button', { class: 'icon-btn del', 'aria-label': 'Borrar medida ' + (i + 1), title: 'Borrar esta medida', onclick: () => { doc.measures.splice(i, 1); checkpoint(); fullRender(); } }, '×')));
    });
  }

  /* ----- Controles sobre el lienzo: esquinas para escalar, círculo para girar ----- */
  // Solo objetos principales (no los de adentro de un grupo)
  const handleTargets = () => [...sel].filter(id => evalCache.has(id)).map(byId).filter(Boolean);
  function selectionBox() {
    const ts = handleTargets();
    return ts.length ? unionBox(ts.map(s => bboxOfItems(worldCache.get(s.id) || []))) : null;
  }
  function drawHandles() {
    if (drag && (drag.mode === 'move' || drag.mode === 'marquee' || drag.mode === 'draw' || drag.mode === 'pan')) return;
    const ts = handleTargets();
    const b = selectionBox();
    if (!ts.length || !b) return;
    if (ts.some(t => nodeShow.has(t.id))) return; // con los puntos visibles se editan puntos, no se escala
    if (ts.some(t => t.locked)) return;
    const px = 1 / view.s, coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches, hs = (coarse ? 20 : 9) * px, pad = (coarse ? 6 : 3) * px;
    const canScale = ts.every(s => SCALABLE.has(s.type));
    const canRotate = ts.every(s => s.type !== 'line');
    const x0 = b.x - pad, y0 = b.y - pad, x1 = b.x + b.w + pad, y1 = b.y + b.h + pad;
    if (canRotate) {
      const cx = (x0 + x1) / 2, ry = y0 - 26 * px;
      svgEl('path', { d: `M${cx} ${y0}V${ry}`, class: 'handle-line', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
      svgEl('circle', { cx, cy: ry, r: (coarse ? 12 : 6) * px, class: 'handle rot', 'data-handle': 'rot', 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
    }
    if (canScale) {
      for (const [name, x, y] of [['nw', x0, y0], ['ne', x1, y0], ['se', x1, y1], ['sw', x0, y1]]) {
        if (coarse) svgEl('rect', { x: x - 24 * px, y: y - 24 * px, width: 48 * px, height: 48 * px, class: 'handle-hit ' + name, 'data-handle': name }, layerOverlay);   // zona grande para el dedo
        svgEl('rect', { x: x - hs / 2, y: y - hs / 2, width: hs, height: hs, class: 'handle ' + name, 'data-handle': name, 'vector-effect': 'non-scaling-stroke' }, layerOverlay);
      }
    }
  }
  function startHandleDrag(kind, p) {
    const ts = handleTargets(), b = selectionBox();
    if (!b) return null;
    const orig = ts.map(s => ({ s, p: { ...s.p } })), params = doc.params.map(q => q.expr);
    const kids = []; const walk = s => { for (const k of s.children || []) { kids.push({ s: k, p: { ...k.p } }); walk(k); } }; ts.forEach(walk);
    orig.kids = kids;
    const C = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    if (kind === 'rot') {
      // Centro de cada objeto (para girar varios juntos alrededor del centro común)
      const centers = ts.map(s => { const bb = bboxOfItems(worldCache.get(s.id) || []); return { x: bb.x + bb.w / 2, y: bb.y + bb.h / 2 }; });
      return { mode: 'rotate', C, a0: Math.atan2(p.y - C.y, p.x - C.x), orig, centers };
    }
    // La esquina opuesta queda fija
    const A = { x: kind.includes('w') ? b.x + b.w : b.x, y: kind.includes('n') ? b.y + b.h : b.y };
    return { mode: 'scale', A, start: p, orig, params };
  }
  function applyHandleDrag(d, p, e) {
    for (const o of d.orig) o.s.p = { ...o.p };
    for (const o of d.orig.kids || []) o.s.p = { ...o.p };
    if (d.params) d.params.forEach((ex, i) => { if (doc.params[i]) doc.params[i].expr = ex; });
    if (d.mode === 'scale') {
      const v0 = { x: d.start.x - d.A.x, y: d.start.y - d.A.y }, v = { x: p.x - d.A.x, y: p.y - d.A.y };
      let k = (v.x * v0.x + v.y * v0.y) / ((v0.x * v0.x + v0.y * v0.y) || 1);
      k = Math.max(0.02, k);
      if (!e.altKey) k = Math.round(k * 100) / 100; // pasos de 1 %
      rewriteScale(d.orig.map(o => o.s), null, d.A.x / unitMM, d.A.y / unitMM, k);
      syncParamInputs(); syncPropInputs();
      $('#stCoords').textContent = `Escala ${fmt(k * 100, 0)} %`;
    } else {
      let deg = (Math.atan2(p.y - d.C.y, p.x - d.C.x) - d.a0) / DEG;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      deg = Math.round(deg * 10) / 10;
      const a = deg * DEG, c = Math.cos(a), sn = Math.sin(a);
      d.orig.forEach((o, i) => {
        const s = o.s;
        s.p.rot = shiftExpr(o.p.rot || '0', deg);
        if (d.orig.length > 1) {
          // Mueve el centro de cada objeto alrededor del centro común
          const q = d.centers[i], dx = q.x - d.C.x, dy = q.y - d.C.y;
          const nx = d.C.x + dx * c - dy * sn, ny = d.C.y + dx * sn + dy * c;
          moveShape(s, { ...s.p }, nx - q.x, ny - q.y);
        }
      });
      $('#stCoords').textContent = `Giro ${fmt(deg, 1)}°` + (e.shiftKey ? '' : ' (Shift: de 15° en 15°)');
    }
    d.changed = true;
    evaluateParams(); drawCanvas(); refreshHints();
  }

  function toWorld(e) {
    const r = svg.getBoundingClientRect();
    return { x: view.x + (e.clientX - r.left) / view.s, y: view.y + (e.clientY - r.top) / view.s };
  }
  const snapOn = e => snap && !(e && e.altKey);
  // Paso del imán en mm (doc.grid está en unidades del documento)
  const gridMM = () => doc.grid * unitMM;
  const snapV = (v, e) => snapOn(e) ? Math.round(v / gridMM()) * gridMM() : v;
  const snapPt = (p, e) => {
    if (!snapOn(e)) return { x: p.x, y: p.y };
    const c = snapCands(new Set(sel)), tol = 7 / view.s, lx = nearestLine(c.xs, p.x, tol), ly = nearestLine(c.ys, p.y, tol);
    return { x: lx !== null ? lx : snapV(p.x, e), y: ly !== null ? ly : snapV(p.y, e) };
  };

  function defaultsFor(type) {
    const has = n => doc.params.some(p => p.name === n);
    return {
      op: type === 'text' ? 'grabado' : 'corte',
      t: has('grosor') ? 'grosor' : nice(3),
      dedo: has('dedo') ? 'dedo' : nice(10),
      kerf: has('kerf') ? 'kerf' : '0',
    };
  }

  // a y b llegan en mm; las propiedades se escriben en la unidad del documento
  function shapeFromDrag(a, b, final) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const tiny = Math.abs(dx) < 1 && Math.abs(dy) < 1 && final;
    const s = { id: uid(), type: tool, name: '', op: defaultsFor(tool).op, p: {} };
    const f = mm => fmt(mm / unitMM);
    switch (tool) {
      case 'rect':
      case 'panel':
      case 'hinge': {
        const r = rectFrom(a, b);
        Object.assign(s.p, { x: f(r.x), y: f(r.y), w: f(r.w), h: f(r.h), rot: '0' });
        if (tiny) Object.assign(s.p, { rect: { w: nice(50), h: nice(30) }, panel: { w: nice(100), h: nice(60) }, hinge: { w: nice(60), h: nice(40) } }[tool]);
        if (tool === 'rect') s.p.r = '0';
        else if (tool === 'hinge') Object.assign(s.p, { largo: nice(20), puente: nice(3), paso: isInch() ? '0.08' : '2' });
        else {
          const d = defaultsFor('panel');
          Object.assign(s.p, { t: d.t, dedo: d.dedo, kerf: d.kerf, top: 'dedos', right: 'dedos', bottom: 'dedos', left: 'dedos' });
        }
        break;
      }
      case 'box': {
        const d = defaultsFor('panel');
        const has = n => doc.params.some(p => p.name === n);
        Object.assign(s.p, {
          uniones: 'dedos', tapa: 'si', medidas: 'exteriores', x: f(a.x), y: f(a.y),
          ancho: has('ancho') ? 'ancho' : nice(100), profundo: has('profundo') ? 'profundo' : nice(80), alto: has('alto') ? 'alto' : nice(60),
          t: d.t, dedo: d.dedo, kerf: d.kerf, sep: has('sep') ? 'sep' : nice(5), rot: '0',
        });
        break;
      }
      case 'circle':
      case 'polygon': {
        Object.assign(s.p, { x: f(a.x), y: f(a.y), d: tiny ? nice(tool === 'circle' ? 30 : 40) : f(2 * Math.hypot(dx, dy)), rot: '0' });
        if (tool === 'polygon') s.p.n = '6';
        break;
      }
      case 'line': {
        Object.assign(s.p, { x: f(a.x), y: f(a.y), x2: tiny ? shiftExpr(f(a.x), parseFloat(nice(50))) : f(b.x), y2: f(tiny ? a.y : b.y) });
        break;
      }
    }
    return s;
  }

  function nextName(label) {
    let k = 1;
    const names = new Set(allShapes().map(s => s.name));
    while (names.has(`${label} ${k}`)) k++;
    return `${label} ${k}`;
  }

  function addShape(s) {
    s.name = s.name || nextName(TYPES[s.type].label);
    doc.shapes.push(s);
    sel = new Set([s.id]);
    checkpoint();
    setTool('select');
    fullRender();
  }

  /* ----- Tableta y lápiz: toques más generosos y "Sumar" en vez de Shift ----- */
  const COARSE = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  let hitK = 1;                 // multiplicador del área de toque (dedo 2.4, lápiz 1.5, ratón 1)
  let addMode = false;          // "Sumar": equivale a mantener Shift
  const sh = e => !!(e.shiftKey || addMode);
  const setHitK = e => { hitK = e.pointerType === 'touch' ? 2.4 : e.pointerType === 'pen' ? 1.5 : 1; };

  // iPad/Safari: que el lienzo no haga zoom de página, desplazamiento ni menú al tocar
  for (const t of ['touchstart', 'touchmove']) stage.addEventListener(t, e => { if (e.cancelable && e.target.closest && !e.target.closest('.stage-controls, .measure-bar')) e.preventDefault(); }, { passive: false });
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, e => e.preventDefault(), { passive: false });

  /* ----- Tableta: pellizcar con dos dedos para acercar, alejar y mover el área de trabajo ----- */
  const touches = new Map();
  let pinch = null;
  // Un dedo "primario" empieza un gesto nuevo: cualquier toque anterior ya terminó
  svg.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' && e.isPrimary) { touches.clear(); pinch = null; }
  }, { capture: true });
  const touchMid = () => { const [a, b] = [...touches.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
  svg.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) {
      if (drag) {
        if (drag.mode === 'move' && drag.moved && drag.orig) for (const o of drag.orig) Object.assign(o.s.p, o.p);
        drag = null; stage.classList.remove('panning'); snapLines = null;
      }
      const m = touchMid(), r = svg.getBoundingClientRect();
      pinch = { d0: m.d, s0: view.s, wx: view.x + (m.x - r.left) / view.s, wy: view.y + (m.y - r.top) / view.s };
      fullRender();
      e.stopImmediatePropagation();
    } else if (touches.size > 2 || pinch) e.stopImmediatePropagation();
  }, { capture: true });
  svg.addEventListener('pointermove', e => {
    if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinch || touches.size < 2) return;
    const m = touchMid(), r = svg.getBoundingClientRect();
    view.s = Math.max(0.2, Math.min(80, pinch.s0 * m.d / pinch.d0));
    view.x = pinch.wx - (m.x - r.left) / view.s;
    view.y = pinch.wy - (m.y - r.top) / view.s;
    drawCanvas();
    e.stopImmediatePropagation();
  }, { capture: true });
  // Al levantar un dedo (aunque el aviso llegue a otro elemento) se olvida su toque: así un toque perdido no bloquea el lienzo
  const touchGone = e => {
    if (e.pointerType !== 'touch') return;
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
    if (!touches.size) { pinch = null; }
  };
  window.addEventListener('pointerup', touchGone, { capture: true });
  window.addEventListener('pointercancel', touchGone, { capture: true });
  /* ----- Puntero ----- */
  svg.addEventListener('pointerdown', e => {
    setHitK(e);
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* el navegador no lo permite: se sigue sin agarre */ }
    const p = toWorld(e);
    if (e.button === 1 || spaceDown || tool === 'hand') {
      drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
      stage.classList.add('panning');
      return;
    }
    if (e.button !== 0) return;
    const handle = tool === 'select' && e.target.closest && e.target.closest('[data-handle]');
    const arcH = tool === 'select' && e.target.closest && e.target.closest('[data-arc]');
    if (arcH) { drag = startArcDrag(arcH.dataset.arc); drag.start = p; return; }
    if (tool === 'select' && !handle && nodeShow.size) {
      const bh = bezHandleNear(p);
      if (bh) { drag = startBezDrag(bh); drag.start = p; return; }
      const hit = nodeNear(p) || segNear(p) || csegNear(p);
      if (hit && scissorsOn) {
        const nd = hit.kind === 'seg' || hit.kind === 'cseg' ? insertNode(hit) : hit;
        scissorsOn = false; svg.style.cursor = '';   // la tijera se usa una vez por activación
        if (nd && nd.key && cutAtNode(nd.id, nodeParts(nd.key).pi, nodeParts(nd.key).vi)) { nodeSel.clear(); nodeHover = null; checkpoint(); fullRender(); msg('Cortado. Ahora hay dos extremos en ese punto: puedes mover cada uno. La tijera se desactivó.'); }
        else { msg('No se pudo cortar ahí. La tijera se desactivó.'); fullRender(); }
        return;
      }
      if (hit) {
        let d = null;
        if (hit.kind === 'seg' || hit.kind === 'cseg') d = startNodeDrag(insertNode(hit), false);
        else d = startNodeDrag(hit, sh(e));
        if (d) { d.start = p; drag = d; }
        return;
      }
      if (anyEditable() && (nodeBoxMode || !(e.target.closest && e.target.closest('[data-id]')))) {
        drag = { mode: 'nmarq', start: p, cur: p, add: sh(e), had: nodeSel.size > 0 };
        return;
      }
    }
    if (handle) {
      drag = startHandleDrag(handle.dataset.handle, p);
      return;
    }
    if (tool === 'select') {
      const gh = !handle && guideAt(p);
      if (gh) { drag = { mode: 'guide', g: gh, del: false }; return; }
      const hit = e.target.closest && e.target.closest('[data-id]');
      let id = hit && hit.dataset.id;
      // Alt (Option) + clic: elige la figura que está debajo de la de arriba, y así en cada clic
      const stack = stackAt(e);
      if (id && e.altKey && stack.length > 1) { const cur = stack.findIndex(x => sel.has(x)); id = stack[(cur + 1) % stack.length]; sel = new Set([id]); }
      const dbl = isDoubleClick(e, id);
      if (dbl && enterGroup(id, p)) {
        drag = { mode: 'move', start: p, moved: false, orig: [...sel].map(byId).filter(Boolean).map(s => ({ s, p: { ...s.p } })) };
        return;
      }
      if (dbl && id) { toggleNodes(sel.size === 1 && topOf([...sel][0]) && topOf([...sel][0]).id === id ? [...sel][0] : id); return; }
      const wasSelected = !!id && sel.has(id);
      if (id) {
        // Si hay un hijo de este grupo seleccionado (desde la lista o con doble clic), se mueve el hijo.
        const insideSel = [...sel].some(sid => sid !== id && topOf(sid) && topOf(sid).id === id);
        if (sh(e)) { sel.has(id) ? sel.delete(id) : sel.add(id); }
        else if (!sel.has(id) && !insideSel) sel = new Set([id]);
        // Tocar otra vez una figura que ya estaba elegida (sin arrastrar) pasa a la que está debajo
        const again = !sh(e) && !e.altKey && sel.size === 1 && sel.has(id) && wasSelected && stack.length > 1;
        drag = { mode: 'move', start: p, moved: false, bbox0: selectionBox(), orig: [...sel].map(byId).filter(s => s && !s.locked).map(s => ({ s, p: { ...s.p } })), cycle: again ? stack : null };
        buildInspector(); buildObjects(); drawCanvas();
      } else {
        drag = { mode: 'marquee', start: p, cur: p, base: sh(e) ? new Set(sel) : new Set() };
        if (!sh(e) && sel.size) { sel.clear(); buildInspector(); buildObjects(); drawCanvas(); }
      }
    } else if (tool === 'pen') {
      e.preventDefault();
      const now = performance.now();
      if (pen.last && now - pen.last.t < (e.pointerType === 'touch' ? 550 : 350) && Math.hypot(e.clientX - pen.last.x, e.clientY - pen.last.y) < (e.pointerType === 'touch' ? 30 : 6) && pen.nodes.length >= 2) { penFinish(false); return; }
      pen.last = { t: now, x: e.clientX, y: e.clientY };
      if (pen.nodes.length >= 3 && Math.hypot(pen.nodes[0].p[0] - p.x, pen.nodes[0].p[1] - p.y) * view.s < 9 * hitK) { penFinish(true); return; }
      const q = snapPt(p, e);
      pen.nodes.push({ p: [q.x, q.y], i: null, o: null, s: false });
      drag = { mode: 'pen', start: p };
      drawOverlay();
    } else if (tool === 'measure') {
      e.preventDefault();
      measureClick(e, p);
    } else if (tool === 'text') {
      // Evita que el navegador le quite el foco al campo "Texto" después del clic (así se puede escribir enseguida)
      e.preventDefault();
      const q = snapPt(p, e);
      const d = defaultsFor('text');
      addShape({ id: uid(), type: 'text', name: '', op: d.op, p: { texto: 'Evergreen', x: fmt(q.x / unitMM), y: fmt(q.y / unitMM), tam: nice(10), rot: '0' } });
      const focusText = () => { const f = $('#inspector input[data-key="texto"]'); if (f) { f.focus(); f.select(); } };
      focusText();
      setTimeout(focusText, 0);
      msg('Escribe el texto en Propiedades → Texto (o usa el botón {{nombre}} para nombres por lote).');
    } else {
      const q = snapPt(p, e);
      drag = { mode: 'draw', start: q, cur: q };
    }
  });

  // Todas las figuras que hay bajo el puntero, de arriba hacia abajo (sin repetir)
  function stackAt(e) {
    const out = [];
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const d = el.closest && el.closest('[data-id]');
      const id = d && d.dataset.id, s = id && byId(id);
      if (id && s && !s.hidden && !out.includes(id)) out.push(id);
    }
    return out;
  }
  // Orden de las figuras (la última de la lista queda arriba): al frente, al fondo, o un paso adelante / atrás
  function reorderSel(how) {
    const shapes = [...sel].map(byId).filter(Boolean);
    if (!shapes.length) return;
    const lists = new Map();
    for (const s of shapes) { const l = listOf(s.id); if (!lists.has(l)) lists.set(l, new Set()); lists.get(l).add(s); }
    let moved = false;
    for (const [list, set] of lists) {
      const before = list.map(x => x.id).join();
      const pick = list.filter(x => set.has(x)), rest = list.filter(x => !set.has(x));
      let next;
      if (how === 'front') next = [...rest, ...pick];
      else if (how === 'back') next = [...pick, ...rest];
      else {
        next = [...list];
        if (how === 'forward') { for (let i = next.length - 2; i >= 0; i--) if (set.has(next[i]) && !set.has(next[i + 1])) [next[i], next[i + 1]] = [next[i + 1], next[i]]; }
        else { for (let i = 1; i < next.length; i++) if (set.has(next[i]) && !set.has(next[i - 1])) [next[i], next[i - 1]] = [next[i - 1], next[i]]; }
      }
      list.splice(0, list.length, ...next);
      if (list.map(x => x.id).join() !== before) moved = true;
    }
    if (!moved) { msg(how === 'front' || how === 'forward' ? 'Ya está arriba de todo.' : 'Ya está hasta el fondo.'); return; }
    checkpoint(); fullRender();
    msg({ front: 'Al frente: ahora está encima de todas.', back: 'Al fondo: ahora está detrás de todas.', forward: 'Subió un lugar.', backward: 'Bajó un lugar.' }[how], 3000);
  }
  // Doble clic sobre un grupo: selecciona el objeto de adentro que está bajo el puntero.
  // (Se detecta a mano: el lienzo se redibuja al primer clic y el navegador no envía "dblclick".)
  let lastDown = { t: 0, x: 0, y: 0, id: null };
  function isDoubleClick(e, id) {
    const now = performance.now();
    const dbl = id && id === lastDown.id && now - lastDown.t < (e.pointerType === 'touch' ? 550 : 400) && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < (e.pointerType === 'touch' ? 30 : 6);
    lastDown = dbl ? { t: 0, x: 0, y: 0, id: null } : { t: now, x: e.clientX, y: e.clientY, id };
    return dbl;
  }
  function enterGroup(topId, p) {
    const top = byId(topId);
    if (!top || top.type !== 'group') return false;
    const inside = s => { const b = bboxOfItems(worldCache.get(s.id) || []); return b && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h; };
    let cur = top, found = null;
    while (cur && cur.type === 'group') {
      const kid = [...(cur.children || [])].reverse().find(inside);
      if (!kid) break;
      found = kid; cur = kid;
    }
    if (!found) return false;
    sel = new Set([found.id]); buildInspector(); buildObjects(); drawCanvas();
    msg(`Editando "${found.name}" dentro de "${top.name}". Esc para salir.`);
    return true;
  }

  svg.addEventListener('pointermove', e => {
    const p = toWorld(e);
    lastPointer = p;
    $('#stCoords').textContent = `x ${fmt(p.x / unitMM, isInch() ? 3 : 1)} · y ${fmt(p.y / unitMM, isInch() ? 3 : 1)} ${unitLabel()}`;
    if (tool === 'measure' && !drag) measureMove(e, p);
    if (tool === 'pen' && !drag && pen.nodes.length) { pen.cur = { x: p.x, y: p.y }; drawOverlay(); }
    if (!drag && nodeShow.size) {
      updateNodeHover(p);
      const q = nodeHover && nodeHover.kind === 'node' && nodeHover;
      if (q) $('#stCoords').textContent = `Punto  x ${fmt(q.x / unitMM, isInch() ? 3 : 2)} · y ${fmt(q.y / unitMM, isInch() ? 3 : 2)} ${unitLabel()}`;
    }
    if (!drag) return;
    if (drag.mode === 'pan') {
      view.x = drag.vx - (e.clientX - drag.sx) / view.s;
      view.y = drag.vy - (e.clientY - drag.sy) / view.s;
      drawCanvas();
    } else if (drag.mode === 'guide') {
      const r = svg.getBoundingClientRect(), v = drag.g.axis === 'x' ? p.x : p.y;
      drag.g.pos = snapOn(e) ? snapV(v, e) : v;
      drag.del = drag.g.axis === 'x' ? e.clientX - r.left < RULER : e.clientY - r.top < RULER;
      drawOverlay();
    } else if (drag.mode === 'arc') {
      applyArcDrag(drag, p);
    } else if (drag.mode === 'bez') {
      applyBezDrag(drag, p, e);
    } else if (drag.mode === 'pen') {
      const nd = pen.nodes[pen.nodes.length - 1], hv = [p.x - nd.p[0], p.y - nd.p[1]];
      if (Math.hypot(hv[0], hv[1]) * view.s > 4) { nd.o = hv; nd.i = [-hv[0], -hv[1]]; nd.s = true; } else { nd.o = null; nd.i = null; nd.s = false; }
      drawOverlay();
    } else if (drag.mode === 'node') {
      applyNodeDrag(drag, p, e);
    } else if (drag.mode === 'nmarq') {
      drag.cur = p; drawOverlay();
    } else if (drag.mode === 'scale' || drag.mode === 'rotate') {
      applyHandleDrag(drag, p, e);
    } else if (drag.mode === 'move') {
      const [dx, dy] = snapMoveDelta(drag, p.x - drag.start.x, p.y - drag.start.y, e);
      if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) * view.s < 3) return;
      drag.moved = true;
      for (const o of drag.orig) moveShape(o.s, o.p, dx, dy);
      evaluateParams(); drawCanvas();
    } else if (drag.mode === 'marquee') {
      drag.cur = p;
      const m = rectFrom(drag.start, drag.cur);
      sel = new Set(drag.base);
      for (const [id, r] of evalCache) {
        const b = r.bbox, sh = byId(id);
        if (sh && (sh.hidden || sh.locked)) continue;
        if (b && b.x < m.x + m.w && b.x + b.w > m.x && b.y < m.y + m.h && b.y + b.h > m.y) sel.add(id);
      }
      drawCanvas();
    } else if (drag.mode === 'draw') {
      drag.cur = snapPt(p, e);
      drawOverlay();
    }
  });

  function endDrag() {
    if (!drag) return;
    const d = drag;
    drag = null;
    stage.classList.remove('panning');
    if (snapLines) { snapLines = null; drawOverlay(); }
    if (d.mode === 'guide') { if (d.del) doc.guides = doc.guides.filter(x => x !== d.g); checkpoint(); drawOverlay(); buildInspector(); }
    else     if (d.mode === 'arc') { if (d.raf) cancelAnimationFrame(d.raf); if (d.moved) { checkpoint(); buildInspector(); } drawCanvas(); }
    else     if (d.mode === 'bez') { if (d.raf) cancelAnimationFrame(d.raf); if (d.moved) { checkpoint(); buildInspector(); } drawCanvas(); }
    else if (d.mode === 'pen') { drawOverlay(); }
    else if (d.mode === 'node') { if (d.raf) cancelAnimationFrame(d.raf); if (d.moved) { checkpoint(); buildInspector(); } drawCanvas(); }
    else if (d.mode === 'nmarq') {
      const b = rectFrom(d.start, d.cur);
      if (b.w * view.s < 4 && b.h * view.s < 4) { if (d.had) { nodeSel.clear(); } else { sel.clear(); nodeHover = null; buildInspector(); buildObjects(); } }
      else { selectNodesIn(b, d.add); if (nodeSel.size) msg(`${nodeSel.size} punto(s) elegido(s), en naranja. Arrastra uno para moverlos juntos, o usa los botones de abajo.`); }
      drawCanvas();
    }
    else if (d.mode === 'move' && !d.moved && d.cycle) {
      const cur = d.cycle.findIndex(x => sel.has(x)), nx = d.cycle[(cur + 1) % d.cycle.length];
      sel = new Set([nx]); buildInspector(); buildObjects(); drawCanvas();
      msg(`Elegida: ${(byId(nx) || {}).name || 'figura'} (la de abajo). Vuelve a tocar para ir a la siguiente.`, 3500);
    }
    else if (d.mode === 'move' && d.moved) { checkpoint(); buildInspector(); }
    else if ((d.mode === 'scale' || d.mode === 'rotate') && d.changed) { checkpoint(); buildInspector(); drawCanvas(); }
    else if (d.mode === 'marquee') { buildInspector(); buildObjects(); drawCanvas(); }
    else if (d.mode === 'draw') addShape(shapeFromDrag(d.start, d.cur, true));
  }
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);
  window.addEventListener('pointerup', endDrag);
  // Con el dedo, el navegador da el "agarre" al elemento tocado (un punto, una pieza); al pasárselo al lienzo avisa
  // con lostpointercapture desde ese elemento. Eso NO debe terminar el arrastre: solo cuando lo suelta el lienzo.
  svg.addEventListener('lostpointercapture', e => { if (e.target === svg) endDrag(); });

  // dx, dy en mm
  function moveShape(s, orig, dxMM, dyMM) {
    const dx = parseFloat(fmt(dxMM / unitMM)), dy = parseFloat(fmt(dyMM / unitMM));
    s.p.x = shiftExpr(orig.x ?? '0', dx);
    s.p.y = shiftExpr(orig.y ?? '0', dy);
    if (s.type === 'line') { s.p.x2 = shiftExpr(orig.x2, dx); s.p.y2 = shiftExpr(orig.y2, dy); }
    if (s.p.rep === 'circular' && orig.repCx) { s.p.repCx = shiftExpr(orig.repCx, dx); s.p.repCy = shiftExpr(orig.repCy, dy); }
  }

  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const zoom = e.ctrlKey || e.metaKey || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40);
    if (zoom) {
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
      zoomAt(toWorld(e), view.s * factor, e);
    } else {
      view.x += e.deltaX / view.s; view.y += e.deltaY / view.s;
      drawCanvas();
    }
  }, { passive: false });

  function zoomAt(p, s, e) {
    s = Math.max(0.2, Math.min(80, s));
    const r = svg.getBoundingClientRect();
    const px = e ? e.clientX - r.left : r.width / 2, py = e ? e.clientY - r.top : r.height / 2;
    view.s = s;
    view.x = p.x - px / s; view.y = p.y - py / s;
    drawCanvas();
  }
  function zoomCenter(f) {
    const W = stage.clientWidth, H = stage.clientHeight;
    zoomAt({ x: view.x + W / 2 / view.s, y: view.y + H / 2 / view.s }, view.s * f);
  }
  function fitView() {
    evaluateParams(); evaluateAll();
    // Se ajusta a las piezas; si no hay ninguna, al área de la máquina
    const b = unionBox([...evalCache.values()].map(r => r.bbox)) || { x: 0, y: 0, w: doc.sheet.w, h: doc.sheet.h };
    b.w = Math.max(b.w, 10); b.h = Math.max(b.h, 10);
    const W = stage.clientWidth, H = stage.clientHeight, pad = 40;
    view.s = Math.max(0.2, Math.min(80, Math.min((W - 2 * pad) / b.w, (H - 2 * pad) / b.h)));
    view.x = b.x - (W / view.s - b.w) / 2;
    view.y = b.y - (H / view.s - b.h) / 2;
    drawCanvas();
  }

  /* ================= Herramientas ================= */
  function setTool(t) {
    tool = t;
    if (typeof scissorsOn !== 'undefined' && scissorsOn) { scissorsOn = false; svg.style.cursor = ''; }
    for (const b of document.querySelectorAll('#tools button')) b.classList.toggle('active', b.dataset.tool === t);
    stage.classList.toggle('tool-draw', !['select', 'hand'].includes(t));
    stage.classList.toggle('tool-hand', t === 'hand');
    $('#measureBar').hidden = t !== 'measure';
    if (typeof updateSelBar === 'function' && doc) updateSelBar();
    if (t !== 'pen') penCancel();
    meas.a = null; meas.hover = null; meas.cur = null;
    if (t === 'measure') msg('Medir: haz clic en dos puntos (se pegan a esquinas, centros y bordes) o cambia a "Ranura o contorno".');
    if (doc) drawOverlay();
  }
  $('#tools').addEventListener('click', e => {
    const b = e.target.closest('button[data-tool]');
    if (b) setTool(b.dataset.tool);
  });

  /* ================= Panel: Parámetros ================= */
  function stepper(input, onStep, isLength = true) {
    input.addEventListener('keydown', e => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      if (!isNumeric(input.value)) return;
      e.preventDefault();
      const step = isLength && isInch() ? (e.shiftKey ? 1 : e.altKey ? 0.0625 : 0.125) : (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
      input.value = fmt(parseFloat(input.value) + (e.key === 'ArrowUp' ? step : -step));
      onStep(input.value);
      liveRender();
      checkpoint();
    });
  }

  function buildParams() {
    const box = $('#params');
    box.replaceChildren();
    if (!doc.params.length) {
      box.append(h('p', { class: 'empty' }, 'Crea parámetros (ej. ancho, grosor) y úsalos en las medidas. Al cambiarlos, todo el diseño se actualiza.'));
      return;
    }
    doc.params.forEach((p, i) => {
      const name = h('input', { class: 'pname', value: p.name, spellcheck: 'false', 'aria-label': 'Nombre del parámetro' });
      name.addEventListener('change', () => renameParam(p, name));
      const ex = h('input', { class: 'pexpr', value: p.expr, spellcheck: 'false', 'aria-label': 'Valor de ' + p.name });
      ex.addEventListener('input', () => { p.expr = ex.value; liveRender(); });
      ex.addEventListener('change', checkpoint);
      stepper(ex, v => { p.expr = v; });
      const val = h('span', { class: 'hint', 'data-hint': 'p:' + i });
      const del = h('button', { class: 'icon-btn del', title: 'Eliminar parámetro', 'aria-label': 'Eliminar ' + p.name, onclick: () => { doc.params.splice(i, 1); checkpoint(); fullRender(); } }, '×');
      box.append(h('div', { class: 'param-row' }, name, h('span', { class: 'eq' }, '='), ex, val, del));
    });
  }

  function renameParam(p, input) {
    const nv = input.value.trim();
    if (nv === p.name) return;
    if (!NAME_RE.test(nv) || doc.params.some(q => q !== p && q.name === nv) || FUNCS[nv.toLowerCase()] || UNIT_MM[nv.toLowerCase()] || CONSTS[nv.toLowerCase()] !== undefined) {
      input.value = p.name;
      msg('Nombre no válido o repetido. Usa letras, números y _ (sin espacios).');
      return;
    }
    const re = wordRe(p.name);
    for (const q of doc.params) q.expr = q.expr.replace(re, `$1${nv}`);
    for (const s of allShapes()) {
      for (const k in s.p) {
        if (!NON_EXPR.has(k) && typeof s.p[k] === 'string') s.p[k] = s.p[k].replace(re, `$1${nv}`);
      }
    }
    p.name = nv;
    checkpoint();
    fullRender();
  }

  function addParam(name, expr, focus = true) {
    let base = name || 'param', n = base, k = 2;
    while (doc.params.some(p => p.name === n)) n = base + k++;
    doc.params.push({ name: n, expr: expr || '10' });
    checkpoint();
    fullRender();
    if (focus) {
      const inputs = document.querySelectorAll('#params .pname');
      const last = inputs[inputs.length - 1];
      if (last) { last.focus(); last.select(); }
    }
    return n;
  }

  /* ================= Panel: Propiedades ================= */
  function propRow(labelText, control, hintKey, extra) {
    const field = h('div', { class: 'field' }, control, hintKey ? h('span', { class: 'hint', 'data-hint': hintKey }) : null);
    return h('div', { class: 'prop-row' }, h('label', {}, labelText), field, extra || h('span'));
  }
  function selectEl(options, value, label, onChange) {
    const s = h('select', { 'aria-label': label });
    for (const k in options) s.append(h('option', { value: k }, options[k]));
    s.value = value;
    s.addEventListener('change', () => onChange(s.value));
    return s;
  }
  function exprRow(s, key, label) {
    const inp = h('input', { value: s.p[key] ?? '', spellcheck: 'false', 'data-key': key, 'aria-label': label });
    inp.addEventListener('input', () => { s.p[key] = inp.value; liveRender(); });
    inp.addEventListener('change', checkpoint);
    stepper(inp, v => { s.p[key] = v; }, isLengthKey(key));
    const promote = h('button', {
      class: 'promote', title: 'Convertir en parámetro', 'aria-label': 'Convertir ' + label + ' en parámetro',
      onclick: () => {
        const pname = addParam(PROMOTE_NAMES[key] || key, s.p[key] || '0', false);
        s.p[key] = pname;
        checkpoint(); fullRender();
        msg(`Nuevo parámetro "${pname}". Puedes renombrarlo en el panel Parámetros.`);
      },
    }, 'ƒ');
    return propRow(label, inp, `s:${s.id}:${key}`, promote);
  }

  // Valores iniciales útiles al elegir un tipo de repetición
  function repDefaults(s, mode) {
    const b = bboxOfItems(worldCache.get(s.id) || []) || { x: 0, y: 0, w: 20, h: 20 };
    const gap = parseFloat(nice(5)) * unitMM;
    const u = mm => fmt(mm / unitMM, isInch() ? 3 : 2);
    const p = s.p;
    if (mode === 'fila') Object.assign(p, { repN: p.repN || '4', repDx: p.repDx || u(b.w + gap), repDy: p.repDy || '0' });
    if (mode === 'cuadricula') Object.assign(p, { repN: p.repN || '3', repM: p.repM || '2', repDx: p.repDx || u(b.w + gap), repDy: p.repDy || u(b.h + gap) });
    if (mode === 'circular') {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2 + Math.max(b.h, 20);
      Object.assign(p, { repN: p.repN || '6', repCx: p.repCx || u(cx), repCy: p.repCy || u(cy), repA: p.repA || '360' });
    }
  }

  function cutOrderSection() {
    const sel2 = selectEl({ auto: 'Agujeros primero, pieza por pieza (recomendado)', lista: 'Como están en el diseño' }, doc.cutOrder || 'auto', 'Orden de corte', v => { doc.cutOrder = v; checkpoint(); });
    return h('div', { class: 'cut-order-box' }, h('div', { class: 'insp-sub' }, 'Corte del láser'), propRow('Orden de corte', sel2),
      h('p', { class: 'tip' }, 'Al exportar, el grabado va primero y el corte al final; en el corte, lo de adentro (agujeros, bisagras) antes que el contorno de cada pieza, para que nada se mueva.'),
      h('button', { class: 'wide', onclick: () => withFonts(openSimulation) }, 'Simular el corte (orden y tiempo)'));
  }
  // Resumen del último acomodo y exportación por hoja
  function nestSection() {
    const n = doc.nest;
    if (!n || !n.count) return h('div', { class: 'nest-box' }, h('div', { class: 'insp-sub' }, 'Acomodo de piezas'), h('button', { class: 'wide', onclick: openNest }, 'Acomodar piezas (ahorrar madera)'));
    const area = n.w * n.h, u = v => fmt(v / unitMM, isInch() ? 1 : 0);
    const lines = n.used.map((a, i) => `Hoja ${i + 1}: ${n.pieces[i]} pieza(s), madera usada ${fmt(a / area * 100, 0)} %`);
    return h('div', { class: 'nest-box' }, h('div', { class: 'insp-sub' }, 'Acomodo de piezas'),
      h('p', { class: 'tip' }, `${n.count} hoja(s) de ${u(n.w)} × ${u(n.h)} ${unitLabel()}. ` + lines.join(' · ') + (n.failed && n.failed.length ? `. No caben en la hoja: ${n.failed.join(', ')}.` : '')),
      h('div', { class: 'btn-grid' }, h('button', { onclick: openNest }, 'Volver a acomodar'),
        n.count > 1 ? h('button', { onclick: () => exportSheets('svg') }, 'SVG por hoja') : h('button', { onclick: () => withFonts(exportSVG) }, 'Exportar SVG')),
      n.count > 1 ? h('button', { class: 'wide', onclick: () => exportSheets('dxf') }, 'DXF por hoja') : null);
  }

  // Material: madera + grosor (+ kerf). Escribe los parámetros «grosor» y «kerf», que usan todas las plantillas
  const WOODS = ['Basswood (tilo)', 'Walnut (nogal)', 'Mahogany (caoba)', 'Contrachapado (plywood)', 'Acrílico', 'Otro'];
  const THICKNESSES = [[1.5, '1.5 mm (.059")'], [2, '2 mm (.079")'], [3, '3 mm (.118")'], [3.175, '1/8" (.125")'], [4, '4 mm (.157")'], [5, '5 mm (.197")'], [6, '6 mm (.236")'], [6.2, '6.2 mm (.244")'], [6.35, '1/4" (.250")']];
  function setParamMM(name, mm) {
    const v = fmt(mm / unitMM, isInch() ? 4 : 3);
    const p = doc.params.find(q => q.name === name);
    if (p) p.expr = v; else doc.params.push({ name, expr: v });
    checkpoint(); fullRender();
  }
  /* ================= Biblioteca de materiales (tus valores del láser) ================= */
  const MAT_KEY = 'creaciones-evergreen:materials';
  const BUILTIN_MATS = [
    { id: 'basswood', name: 'Basswood (tilo)', thick: [3, 3.175, 6] }, { id: 'walnut', name: 'Walnut (nogal)', thick: [3, 6] },
    { id: 'mahogany', name: 'Mahogany (caoba)', thick: [3, 6] }, { id: 'abedul', name: 'Contrachapado de abedul (plywood)', thick: [3, 4, 6] },
    { id: 'mdf', name: 'MDF', thick: [3, 6] }, { id: 'bambu', name: 'Bambú', thick: [3] }, { id: 'acrilico', name: 'Acrílico', thick: [2, 3, 5] },
    { id: 'carton', name: 'Cartón / cartulina', thick: [1, 1.5] }, { id: 'cuero', name: 'Cuero', thick: [2] }, { id: 'fieltro', name: 'Fieltro', thick: [3] },
  ];
  const loadMats = () => { try { return JSON.parse(localStorage.getItem(MAT_KEY) || '{}') || {}; } catch (e) { return {}; } };
  const saveMats = m => { try { localStorage.setItem(MAT_KEY, JSON.stringify(m)); return true; } catch (e) { return false; } };
  function allMaterials() {
    const st = loadMats(), out = BUILTIN_MATS.map(m => ({ ...m, ...(st[m.id] || {}), thick: [...new Set([...(m.thick), ...((st[m.id] && st[m.id].thick) || [])])].sort((a, b) => a - b) }));
    for (const [id, m] of Object.entries(st)) if (m.custom && !BUILTIN_MATS.some(b => b.id === id)) out.push({ id, ...m, thick: m.thick || [] });
    return out;
  }
  function currentMaterial() {
    const all = allMaterials();
    return all.find(m => m.id === doc.materialId) || all.find(m => m.name === doc.wood) || null;
  }
  const thickKey = mm => fmt(mm, 2);
  function materialSettings(mat, tMM) { const st = loadMats(), rec = st[mat.id] || {}; return (rec.byThick && rec.byThick[thickKey(tMM)]) || null; }
  // Nota con el material y tus valores, para los archivos que exportas (los programas de corte la ignoran)
  function materialNote() {
    const mat = currentMaterial();
    if (!mat) return '';
    const tMM = vars.grosor !== undefined ? vars.grosor * unitMM : null;
    const set = tMM ? materialSettings(mat, tMM) : null;
    const parts = [`Material: ${mat.name}${tMM ? ' ' + fmt(tMM, 2) + ' mm' : ''}`];
    if (set) for (const op of ['corte', 'grabado', 'marcado']) { const v = set[op]; if (v && (v.p || v.v)) parts.push(`${op}: ${v.p ? v.p + '% ' : ''}${v.v ? v.v + ' mm/s ' : ''}${v.n && v.n > 1 ? v.n + ' pasadas' : ''}`.trim()); }
    if (set && set.notas) parts.push(set.notas.replace(/[-<>&\r\n]+/g, ' '));
    return parts.join(' · ');
  }
  function chooseMaterial(id) {
    const mat = allMaterials().find(m => m.id === id);
    if (!mat) return;
    doc.materialId = id; doc.wood = mat.name;
    const st = loadMats(), rec = st[id] || {};
    const gMM = vars.grosor !== undefined ? vars.grosor * unitMM : null;
    if (rec.kerf > 0) { const q = doc.params.find(p => p.name === 'kerf'); const v = fmt(rec.kerf / unitMM, isInch() ? 4 : 3); if (q) q.expr = v; else doc.params.push({ name: 'kerf', expr: v }); }
    if (mat.thick.length && (gMM === null || !mat.thick.some(t => Math.abs(t - gMM) < 0.01)) && doc.params.some(p => p.name === 'grosor')) {
      const q = doc.params.find(p => p.name === 'grosor'); q.expr = fmt(mat.thick[0] / unitMM, isInch() ? 4 : 3);
    }
    checkpoint(); fullRender();
    msg(`Material: ${mat.name}.` + (rec.kerf > 0 ? ` Kerf ${fmt(rec.kerf, 3)} mm de tu biblioteca.` : ' Aún no guardaste tus valores del láser para él: usa «Mis ajustes del láser…».'));
  }
  function openMaterialDialog(isNew) {
    evaluateParams();
    const st = loadMats();
    let mat = isNew ? null : currentMaterial();
    const tMM = vars.grosor !== undefined ? vars.grosor * unitMM : 3;
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-label': 'Material y ajustes del láser' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const name = h('input', { value: mat ? mat.name : '', placeholder: 'Ej.: Cerezo 3 mm' });
    if (mat && BUILTIN_MATS.some(b => b.id === mat.id)) name.disabled = true;
    const thick = h('input', { type: 'number', step: 'any', min: '0.1', value: fmt(tMM / unitMM, isInch() ? 4 : 3) });
    const rec = mat && st[mat.id] || {};
    const kerf = h('input', { type: 'number', step: 'any', min: '0', value: rec.kerf > 0 ? String(fmt(rec.kerf / unitMM, isInch() ? 4 : 3)) : '' , placeholder: isInch() ? '0.004' : '0.1' });
    const cur = mat ? materialSettings(mat, tMM) || {} : {};
    const field = (op, key, ph) => h('input', { type: 'number', step: 'any', min: '0', value: cur[op] && cur[op][key] ? String(cur[op][key]) : '', placeholder: ph, 'aria-label': `${op} ${key}` });
    const rows = { corte: [field('corte', 'p', '%'), field('corte', 'v', 'mm/s'), field('corte', 'n', '1')], grabado: [field('grabado', 'p', '%'), field('grabado', 'v', 'mm/s'), field('grabado', 'n', '1')], marcado: [field('marcado', 'p', '%'), field('marcado', 'v', 'mm/s'), field('marcado', 'n', '1')] };
    const notes = h('textarea', { rows: '3', placeholder: 'Ej.: probado con el soplador al máximo, sale bien con 2 pasadas' }); notes.value = cur.notas || '';
    const status = h('p', { class: 'tip', role: 'status' });
    const table = h('table', { class: 'mat-table' }, h('tr', {}, h('th', {}, ''), h('th', {}, 'Potencia %'), h('th', {}, 'Velocidad mm/s'), h('th', {}, 'Pasadas')),
      ...Object.entries(rows).map(([op, cells]) => h('tr', {}, h('td', {}, op[0].toUpperCase() + op.slice(1)), ...cells.map(c => h('td', {}, c)))));
    const save = h('button', { class: 'primary' }, 'Guardar');
    save.onclick = () => {
      const nm = name.value.trim(), tm = parseFloat(thick.value) * unitMM, km = kerf.value === '' ? 0 : parseFloat(kerf.value) * unitMM;
      if (!nm) { status.textContent = 'Ponle un nombre al material.'; return; }
      if (!(tm > 0)) { status.textContent = 'Escribe el grosor real de la madera.'; return; }
      let id = mat ? mat.id : 'u-' + uid();
      const s2 = loadMats(), r = s2[id] || {};
      if (!BUILTIN_MATS.some(b => b.id === id)) { r.custom = true; r.name = nm; }
      r.thick = [...new Set([...(r.thick || []), +fmt(tm, 2)])].sort((a, b) => a - b);
      if (km > 0) r.kerf = km; else delete r.kerf;
      r.byThick = r.byThick || {};
      const sv = {}; for (const [op, cells] of Object.entries(rows)) { const [p, v, n] = cells.map(c => parseFloat(c.value)); if (p || v || n) sv[op] = { p: p || 0, v: v || 0, n: n || 1 }; }
      if (notes.value.trim()) sv.notas = notes.value.trim();
      if (Object.keys(sv).length) r.byThick[thickKey(tm)] = sv; else delete r.byThick[thickKey(tm)];
      s2[id] = r;
      if (!saveMats(s2)) { status.textContent = 'No se pudo guardar en este navegador.'; return; }
      doc.materialId = id; doc.wood = nm;
      setParamMM('grosor', tm);
      if (km > 0) setParamMM('kerf', km);
      close(); msg(`Guardado «${nm}» (${fmt(tm, 2)} mm). Tus valores se recuerdan en este navegador y salen como nota en los archivos exportados.`);
    };
    const del = mat && !BUILTIN_MATS.some(b => b.id === mat.id) ? h('button', { class: 'danger', onclick: () => { const s2 = loadMats(); delete s2[mat.id]; saveMats(s2); if (doc.materialId === mat.id) doc.materialId = null; close(); fullRender(); msg('Material borrado de tu biblioteca.'); } }, 'Borrar este material') : null;
    dialog.append(h('h2', {}, isNew ? 'Nuevo material' : 'Mis ajustes del láser'),
      h('p', { class: 'tip' }, 'Escribe los valores que TÚ probaste en tu xTool con este material y este grosor. La app los recuerda (en este navegador) y los pone como nota en los SVG y DXF que exportas. Haz siempre una prueba en un recorte antes de cortar la pieza buena.'),
      h('label', {}, 'Material', name), h('div', { class: 'nest-grid' }, h('label', {}, `Grosor real (${unitLabel()})`, thick), h('label', {}, `Kerf medido (${unitLabel()})`, kerf)),
      table, h('label', {}, 'Notas', notes), status, h('div', { class: 'dialog-actions' }, ...(del ? [del] : []), h('button', { onclick: close }, 'Cancelar'), save));
    document.body.append(dialog); dialog.showModal();
  }
  // Plantilla de prueba: ranuras de distinto ancho para medir el kerf de tu madera
  function kerfTestTemplate(units, sheet) {
    const d = newDoc(units);
    if (sheet) d.sheet = { ...sheet };
    const u = mm => fmt(units === 'in' ? mm / 25.4 : mm, units === 'in' ? 4 : 3);
    d.name = 'Prueba de kerf (ajuste de ranuras)';
    d.params = [['grosor', units === 'in' ? '0.118' : '3']].map(([name, expr]) => ({ name, expr }));
    const deltas = [-0.4, -0.3, -0.25, -0.2, -0.15, -0.1, -0.05, 0, 0.05], step = 12, x0 = 12;
    const W = x0 * 2 + (deltas.length - 1) * step, kids = [node('rect', 'Placa', 'corte', { x: '0', y: '0', w: u(W), h: u(60), r: '2', rot: '0' })];
    deltas.forEach((dl, i) => {
      const cx = x0 + i * step;
      kids.push(node('rect', `Ranura ${dl.toFixed(2)}`, 'corte', { x: `${u(cx)} - (grosor + (${u(dl)}))/2`, y: u(22), w: `grosor + (${u(dl)})`, h: u(26), r: '0', rot: '0' }));
    });
    d.shapes = [node('group', 'Placa con ranuras', 'corte', { mode: 'restar', x: '0', y: '0', rot: '0' }, kids)];
    deltas.forEach((dl, i) => d.shapes.push(node('text', `Número ${dl.toFixed(2)}`, 'grabado', { texto: dl.toFixed(2), fuente: 'arial', x: u(x0 + i * step - 4), y: u(16), tam: u(3.5), rot: '0' })));
    d.shapes.push(node('text', 'Instrucción', 'grabado', { texto: 'Prueba tu madera: la ranura donde entra justa da el kerf = -(número)', fuente: 'arial', x: u(3), y: u(56), tam: u(2.6), rot: '0' }));
    return d;
  }

  function materialSection() {
    const gMM = vars.grosor !== undefined ? vars.grosor * unitMM : null;
    const near = THICKNESSES.find(([mm]) => gMM !== null && Math.abs(mm - gMM) < 0.005);
    const opts = { '': gMM === null ? 'Elige el grosor…' : 'Otro grosor' };
    THICKNESSES.forEach(([mm, l]) => { opts[mm] = l; });
    const gIn = h('input', { value: gMM === null ? '' : fmt(gMM / unitMM, isInch() ? 4 : 3), 'aria-label': 'Grosor real' });
    gIn.addEventListener('change', () => { const v = parseFloat(gIn.value); if (v > 0) setParamMM('grosor', v * unitMM); else fullRender(); });
    const kIn = h('input', { value: vars.kerf !== undefined ? fmt(vars.kerf, 4) : '', placeholder: isInch() ? '0.004' : '0.1', 'aria-label': 'Kerf' });
    kIn.addEventListener('change', () => { const v = parseFloat(kIn.value); if (v >= 0) setParamMM('kerf', v * unitMM); else fullRender(); });
    return h('div', { class: 'material-box' },
      h('div', { class: 'insp-sub' }, 'Material'),
      propRow('Material', (() => {
        const cm = currentMaterial(), opts2 = Object.fromEntries(allMaterials().map(m => [m.id, m.name]));
        opts2.__nuevo = '＋ Nuevo material…';
        return selectEl(opts2, cm ? cm.id : '', 'Material', v => { if (v === '__nuevo') { openMaterialDialog(true); fullRender(); } else chooseMaterial(v); });
      })()),
      h('button', { class: 'wide', onclick: () => openMaterialDialog(false), title: 'Guarda la potencia y la velocidad que te funcionaron para este material y grosor' }, 'Mis ajustes del láser…'),
      propRow('Grosor', selectEl(opts, near ? String(near[0]) : '', 'Grosor de la madera', v => { if (v !== '') setParamMM('grosor', parseFloat(v)); })),
      propRow(`Grosor real (${unitLabel()})`, gIn),
      propRow(`Kerf (${unitLabel()})`, kIn),
      (() => { const nt = materialNote(); return nt ? h('p', { class: 'tip' }, nt) : null; })(),
      h('p', { class: 'tip' }, 'Mide tu madera con un calibre y escribe el grosor real. Todas las cajas, dedos y ranuras se recalculan solas con ese grosor. La especie (basswood, walnut, mahogany) no cambia las medidas, solo el grosor; el kerf sí puede variar un poco por madera.'));
  }

  // Resumen de las piezas de cubierta y cuánto crece la caja por fuera
  function coverText(s) {
    const m = modelOf(s, true);
    const cv = m ? m.panels.filter(q => q.name.startsWith('Cubierta')) : [];
    if (!cv.length) return 'Las medidas no alcanzan para la cubierta: revisa su grosor.';
    const c = cv[0].th, u = v => fmt(v / unitMM, isInch() ? 3 : 2), ul = unitLabel();
    return `Piezas de cubierta (grosor ${u(c)} ${ul}) — ` + cv.map(q => `${q.name.replace('Cubierta ', '')}: ${u(q.w)} × ${u(q.h)} ${ul}`).join(' · ')
      + `. La caja crece ${u(c)} ${ul} por cada lado cubierto (hacia afuera), así que mide ${u(2 * c)} ${ul} más en ancho y profundo.`;
  }
  const coverTip = s => h('p', { class: 'tip', id: 'covTip' }, coverText(s));
  function updateCoverTip(s) { const el = $('#covTip'); if (el && s.p.cubierta === 'si') el.textContent = coverText(s); }

  // Muestra y deja editar los puntos de las figuras que hay dentro de un grupo (sin doble clic)
  function editPointsOf(shapes) {
    const leaves = [];
    const walkDown = s => { if (s.type === 'group') (s.children || []).forEach(walkDown); else leaves.push(s); };
    shapes.forEach(walkDown);
    const ok = leaves.filter(s => !s.hidden && !s.locked);
    if (!ok.length) { msg('No hay figuras visibles dentro para editar sus puntos.'); return; }
    sel = new Set(ok.map(s => s.id));
    for (const s of ok) nodeShow.add(s.id);
    nodeSel.clear(); nodeHover = null;
    msg(`Puntos de ${ok.length} figura(s) del grupo. Pulsa «Elegir todos los puntos» para moverlos juntos, o toca uno para moverlo.`);
    buildInspector(); buildObjects(); drawCanvas();
  }
  function buildInspector() {
    buildInspectorFields();
    refreshHints();
    updateSelBar();
  }

  /* ----- Iconos de acciones en la barra izquierda (agrupar, unir, tijera…) ----- */
  function ensureNodesShown() {
    let any = false;
    for (const id of sel) { const s = byId(id); if (s && importFrame(s)) { nodeShow.add(id); any = true; } }
    if (any) { buildInspector(); drawCanvas(); }
    return any;
  }
  const ACTIONS = {
    group: () => groupSel('grupo'),
    ungroup: () => ungroupSel(),
    unir: () => groupSel('unir'),
    restar: () => groupSel('restar'),
    intersectar: () => groupSel('intersectar'),
    excluir: () => groupSel('excluir'),
    dup: () => duplicateSel(),
    del: () => deleteSel(),
    simplify: () => {
      if (!nodeSel.size && ![...sel].some(id => nodeShow.has(id))) { if (!ensureNodesShown()) { msg('Simplificar funciona con dibujos importados: elige uno primero.'); return; } }
      simplifySelected();
    },
    scissors: () => {
      if (nodeSel.size) { scissorsSelected(); return; }
      if (!ensureNodesShown() && ![...sel].some(id => nodeShow.has(id))) { msg('La tijera funciona con dibujos importados: elige uno primero.'); return; }
      scissorsOn = true; svg.style.cursor = 'crosshair';
      msg('Tijera activa: toca UN punto o borde del contorno para cortar. Esc la desactiva.');
      buildInspector();
    },
  };
  $('#tools').addEventListener('click', e => {
    const b = e.target.closest('button[data-act]');
    if (!b || b.disabled) return;
    const f = ACTIONS[b.dataset.act];
    if (f) f();
  });
  function updateActionIcons() {
    const shapes = [...sel].map(byId).filter(Boolean);
    const many = shapes.length >= 2, one = shapes.length >= 1;
    const editable = shapes.some(s => importFrame(s));
    const canUn = shapes.some(s => s.type === 'group' || SEPARABLE.has(s.type));
    const set = (act, on) => { const b = document.querySelector(`#tools [data-act="${act}"]`); if (b) b.disabled = !on; };
    set('group', many); set('ungroup', canUn); set('unir', many); set('restar', many); set('intersectar', many); set('excluir', many);
    set('scissors', editable); set('simplify', editable); set('dup', one); set('del', one);
  }

  // Barra flotante sobre el lienzo con las acciones de siempre para lo elegido (sin teclado ni panel)
  function updateSelBar() {
    updateActionIcons();
    const bar = $('#selBar');
    if (!bar) return;
    const shapes = [...sel].map(byId).filter(Boolean);
    const can = shapes.length >= 2;
    const canUn = shapes.some(s => s.type === 'group' || SEPARABLE.has(s.type));
    bar.hidden = !shapes.length || tool === 'pen' || tool === 'measure';
    $('#btnSelGroup').hidden = !can;
    $('#btnSelUngroup').hidden = !canUn;
    $('#btnSelWeld').hidden = !(shapes.length === 1 && shapes[0].type === 'text');
    $('#btnSelWeldScore').hidden = !can;
  }
  function buildInspectorFields() {
    const box = $('#inspector');
    box.replaceChildren();
    const shapes = [...sel].map(byId).filter(Boolean);

    if (!shapes.length) {
      const u = unitLabel();
      const numInput = (val, set) => {
        const i = h('input', { value: val, type: 'number', min: '0', step: 'any' });
        i.addEventListener('change', () => { const v = parseFloat(i.value); if (v > 0) { set(v); checkpoint(); fullRender(); } else i.value = val; });
        return i;
      };
      const bedOpts = { '': 'Personalizada' };
      BEDS.forEach((b, i) => { bedOpts[i] = b.label; });
      const bedIdx = BEDS.findIndex(b => b.w === doc.sheet.w && b.h === doc.sheet.h);
      box.append(
        h('div', { class: 'insp-title' }, 'Documento'),
        propRow('Unidades', selectEl({ mm: 'Milímetros (mm)', in: 'Pulgadas (in)' }, doc.units, 'Unidades', setUnits)),
        propRow('Máquina', selectEl(bedOpts, bedIdx < 0 ? '' : String(bedIdx), 'Área de trabajo', v => {
          const b = BEDS[+v];
          if (v !== '' && b) { doc.sheet = { w: b.w, h: b.h }; checkpoint(); fullRender(); fitView(); }
        })),
        propRow(`Área ancho (${u})`, numInput(fmt(doc.sheet.w / unitMM, 3), v => { doc.sheet.w = v * unitMM; })),
        propRow(`Área alto (${u})`, numInput(fmt(doc.sheet.h / unitMM, 3), v => { doc.sheet.h = v * unitMM; })),
        propRow(`Paso imán (${u})`, numInput(doc.grid, v => { doc.grid = v; })),
        guidesSection(),
        cutOrderSection(),
        nestSection(),
        materialSection(),
        h('p', { class: 'tip' }, 'En cualquier medida puedes escribir fórmulas, por ejemplo ', h('code', {}, 'ancho - 2*grosor'),
          ', y mezclar unidades: ', h('code', {}, '3mm'), ', ', h('code', {}, '1/8in'), ' o ', h('code', {}, '2"'),
          '. Flechas ↑↓ cambian números' + (isInch() ? ' (1/8", Shift 1", Alt 1/16").' : ' (1 mm, Shift 10, Alt 0.1).')),
        h('p', { class: 'tip' }, 'Selecciona varias figuras (Shift + clic o arrastrando un recuadro) para unirlas, restarlas o agruparlas.'),
      );
      return;
    }

    if (shapes.length > 1) {
      const sameList = shapes.every(s => listOf(s.id) === listOf(shapes[0].id));
      box.append(
        h('div', { class: 'insp-title' }, `${shapes.length} objetos seleccionados`),
        h('button', { class: 'primary wide', title: 'Agrupa sin combinar (Ctrl+G): se mueven y escalan juntos', onclick: () => groupSel('grupo') }, 'Agrupar'),
        h('button', { class: 'wide', title: 'Muestra los puntos de lo elegido (y de lo que hay dentro de los grupos) para moverlos', onclick: () => editPointsOf(shapes) }, 'Ver y editar puntos'),
        ...(shapes.some(s => nodeShow.has(s.id) && importFrame(s) && !importFrame(s).rotated) ? nodeToolsSection() : []),
        ...(() => { const f = shapes.find(x => x.from && doc.origins && doc.origins[x.from.gid]); return f ? [h('button', { class: 'wide', onclick: () => restoreOrigin(f.from.gid) }, `Volver a «${f.from.name}» con parámetros`)] : []; })(),
        ...(shapes.some(s => SEPARABLE.has(s.type) || (s.type === 'import' && doc.assets[s.p.asset] && doc.assets[s.p.asset].kind === 'vector' && splitPieces(doc.assets[s.p.asset].polys).length > 1))
          ? [h('button', { class: 'primary wide', onclick: () => separateMany(shapes.filter(s => s.type === 'import' || SEPARABLE.has(s.type))) }, 'Separar en piezas independientes')]
          : []),
        ...(shapes.length >= 4 ? [h('button', { class: 'wide', title: 'Elige qué cara es cada pieza y míralas montadas en 3D', onclick: () => openAssembleDialog(shapes) }, 'Armar como caja en 3D…')] : []),
        ...alignmentSection(shapes),
        ...scaleSection(shapes),
        propRow('Operación', selectEl(OPS, shapes.every(s => s.op === shapes[0].op) ? shapes[0].op : '', 'Operación', v => { shapes.forEach(s => { s.op = v; }); checkpoint(); fullRender(); })),
        colorRow(shapes),
        h('div', { class: 'insp-sub' }, 'Combinar'),
        sameList
          ? h('div', { class: 'btn-grid' },
            h('button', { onclick: () => groupSel('unir'), title: 'Une las figuras en una sola silueta' }, 'Unir'),
            h('button', { onclick: () => withFonts(weldAndScore), title: 'Une las figuras y textos en una sola silueta que se corta, y deja el contorno de cada una marcado por dentro (Weld and Score)' }, 'Unir y marcar'),
            h('button', { onclick: () => groupSel('restar'), title: 'A la figura de más abajo en la lista le quita las demás (ej. agujeros)' }, 'Restar'),
            h('button', { onclick: () => groupSel('intersectar'), title: 'Deja solo la parte donde se cruzan' }, 'Intersectar'),
            h('button', { onclick: () => groupSel('excluir'), title: 'Deja todo menos la parte donde se cruzan' }, 'Excluir'),
            h('button', { onclick: () => groupSel('grupo'), title: 'Agrupa sin combinar (Ctrl+G)' }, 'Agrupar'))
          : h('p', { class: 'tip' }, 'Para combinar, los objetos deben estar en el mismo nivel.'),
        h('p', { class: 'tip' }, 'Restar: la figura de más abajo en la lista de Objetos es la pieza; las demás se recortan de ella.'),
        h('div', { class: 'insp-actions' },
          h('button', { onclick: duplicateSel }, 'Duplicar'),
          h('button', { onclick: () => copySel(false), title: 'Cmd+C' }, 'Copiar'),
          h('button', { onclick: () => pasteClip(false), title: 'Cmd+V' }, 'Pegar'),
          h('button', { class: 'danger', onclick: deleteSel }, 'Eliminar')),
      );
      return;
    }

    const s = shapes[0];
    const name = h('input', { value: s.name, 'aria-label': 'Nombre del objeto' });
    name.addEventListener('input', () => { s.name = name.value; buildObjects(); });
    name.addEventListener('change', checkpoint);
    const parent = parentOf(s.id);
    box.append(
      h('div', { class: 'insp-title' }, h('span', { class: 'type' }, TYPES[s.type].label + (parent ? ` · dentro de "${parent.name}"` : ''))),
      propRow('Nombre', name),
    );
    if (s.type === 'group') box.append(h('button', { class: 'wide', title: 'Elige las figuras de adentro y muestra sus puntos para moverlos', onclick: () => editPointsOf([s]) }, 'Ver y editar los puntos de adentro'));
    else if (s.type !== 'text') box.append(h('button', { class: 'wide', title: 'Muestra los puntos de la figura para moverlos (también doble clic o doble toque)', onclick: () => toggleNodes(s.id) }, nodeShow.has(s.id) ? 'Ocultar puntos' : 'Ver y editar puntos'));
    if (nodeShow.has(s.id) && importFrame(s) && !importFrame(s).rotated) box.append(...nodeToolsSection());
    if (s.from && doc.origins && doc.origins[s.from.gid]) {
      box.append(h('div', { class: 'origin-note' },
        h('p', {}, (doc.origins[s.from.gid] && doc.origins[s.from.gid].shape === null) ? `Esta pieza es parte de la caja «${s.from.name}» armada desde un archivo. Puedes verlas montadas en 3D.` : `Esta pieza viene de «${s.from.name}», que se desagrupó. Aquí abajo puedes cambiar los dedos; para otras medidas hay que volver a la caja. También puedes verlas armadas en 3D.`),
        (doc.origins[s.from.gid] && doc.origins[s.from.gid].shape === null) ? null : originFingerEditor(s.from.gid),
        (doc.origins[s.from.gid] && doc.origins[s.from.gid].shape === null) ? null : h('button', { class: 'primary wide', onclick: () => restoreOrigin(s.from.gid) }, `Volver a «${s.from.name}» con parámetros`),
        s.asm ? h('button', { class: 'wide', title: 'Arma las piezas sueltas en 3D; si las agrandas o achicas, el 3D las sigue', onclick: () => open3D(s.from.gid) }, 'Ver las piezas armadas en 3D') : null));
    }
    const isPlainGroup = s.type === 'group' && (s.p.mode || 'grupo') === 'grupo';
    if (!isPlainGroup) box.append(propRow('Operación', selectEl(s.type === 'import' ? IMPORT_OPS : OPS, s.op, 'Operación', v => { s.op = v; checkpoint(); fullRender(); })));
    box.append(colorRow([s]));

    for (const [key, label0, kind] of TYPES[s.type].props) {
      const label = boxLabel(s, key, label0);
      if (key === 'cubierta' && (s.type === 'box' ? !boxFieldHidden(s, key) : s.type === 'taper')) box.append(h('div', { class: 'insp-sub' }, 'Cubierta de otra madera (chapa por fuera)'));
      if (kind === 'edge') {
        box.append(propRow(label, selectEl(EDGE_OPTS, s.p[key] || 'plano', label, v => { s.p[key] = v; checkpoint(); liveRender(); })));
      } else if (s.type === 'box' && boxFieldHidden(s, key)) {
        continue;
      } else if (s.type === 'import' && key === 'h' && s.p.prop !== 'no') {
        continue;
      } else if (s.type === 'polygon' && key === 'profEst' && s.p.forma !== 'estrella') {
        continue;
      } else if (s.type === 'taper' && taperFieldHidden(s, key)) {
        continue;
      } else if (s.type === 'panel' && ((key === 'dedo' && s.p.dedoModo === 'cantidad') || ((key === 'nH' || key === 'nV') && s.p.dedoModo !== 'cantidad'))) {
        continue;
      } else if (s.type === 'basket' && ((['asaAlto', 'asaArco', 'asaAncho', 'asaTexto'].includes(key) && s.p.asa === 'no') || (key === 'marco' && s.p.frente !== 'si'))) {
        continue;
      } else if (s.type === 'box' && key === 'grabadoEn') {
        box.append(h('div', { class: 'insp-sub' }, 'Grabado (nombre o logo)'));
        box.append(propRow(label, selectEl(kind, s.p.grabadoEn || 'auto', label, v => { s.p.grabadoEn = v; checkpoint(); fullRender(); })));
      } else if (s.type === 'box' && key === 'logoTam') {
        const asset = s.p.grabadoLogo && doc.assets && doc.assets[s.p.grabadoLogo];
        if (asset) {
          const row = exprRow(s, key, label);
          row.querySelector('input').placeholder = 'auto';
          box.append(row);
        }
        box.append(h('div', { class: 'logo-row' },
          asset ? h('span', { class: 'logo-name', title: asset.name }, (asset.kind === 'vector' ? 'Logo (vector): ' : 'Logo (imagen): ') + asset.name) : null,
          h('button', { onclick: () => pickLogo(s) }, asset ? 'Cambiar logo' : 'Cargar logo (SVG, PNG o JPG)'),
          asset ? h('button', { class: 'danger', onclick: () => { delete s.p.grabadoLogo; checkpoint(); fullRender(); } }, 'Quitar') : null));
        if (asset && asset.kind === 'image') box.append(h('p', { class: 'tip' }, 'Las imágenes PNG/JPG se graban como foto. Para un grabado más nítido usa el logo en SVG.'));
      } else if (kind && typeof kind === 'object') {
        if (s.type === 'box' && key === 'pared' && s.p.pared === 'si') {
          // (se muestra el aviso justo después de la lista)
        }
        box.append(propRow(label, selectEl(kind, s.p[key] || Object.keys(kind)[0], label, v => {
          s.p[key] = v;
          if (s.type === 'box' && key === 'dedoModo' && v === 'cantidad') fingerDefaults(s);
          if (s.type === 'panel' && key === 'dedoModo' && v === 'cantidad') panelFingerDefaults(s);
          if (s.type === 'polygon' && key === 'forma' && v === 'estrella' && !s.p.profEst) s.p.profEst = '50';
          if (s.type === 'taper' && key === 'dedoModo' && v === 'cantidad') {
            // misma cantidad de dedos que con el ancho actual, para que la caja no cambie al cambiar de modo
            s.p.dedoModo = 'ancho'; // se calcula con el modo anterior
            const m = taperModel(s, true);
            s.p.dedoModo = 'cantidad';
            if (m) { s.p.nEsq = String((m.taper.nSeg + 1) / 2); s.p.nBaseT = String(Math.max(1, Math.round((Math.min(m.taper.nbW, m.taper.nbD) - 1) / 2))); }
          }
          checkpoint(); fullRender();
        })));
        if (key === 'cubiertaLargas' && (s.type === 'box' || s.type === 'taper')) box.append(coverTip(s));
        if (key === 'dedoModo' && ['taper', 'box', 'panel'].includes(s.type) && s.p.dedoModo !== 'cantidad') {
          box.append(h('p', { class: 'tip' }, 'Para escoger cuántos dedos quieres, cambia a «Por cantidad»: aparecen los campos para escribir la cantidad.'));
        }
      } else if (s.type === 'box' && key === 'dedo' && s.p.uniones === 'planas') {
        continue;
      } else if (s.type === 'box' && SLIDE_KEYS.has(key)) {
        const row = exprRow(s, key, label);
        row.querySelector('input').placeholder = key === 'borde' ? 'auto (1.5 × grosor)' : 'auto (0.15 mm)';
        box.append(row);
      } else if (s.type === 'box' && key.startsWith('div')) {
        if (key === 'divX') box.append(h('div', { class: 'insp-sub' }, 'Divisiones internas'));
        const hasDivs = Math.round(num(s, 'divX', 1)) > 1 || Math.round(num(s, 'divZ', 1)) > 1;
        if (key === 'divH' && !hasDivs) continue;
        const row = exprRow(s, key, label);
        if (key === 'divH') row.querySelector('input').placeholder = 'completa';
        else row.querySelector('input').addEventListener('change', () => fullRender());
        box.append(row);
        if (key === 'divH') box.append(h('p', { class: 'tip', id: 'compTip' }));
      } else if (kind === 'mode') {
        box.append(propRow(label, selectEl(MODES, s.p.mode || 'grupo', label, v => { s.p.mode = v; checkpoint(); fullRender(); })));
        if (isPlainGroup) box.append(h('p', { class: 'tip' }, 'Cada objeto del grupo conserva su propia operación (corte, grabado o marcado).'));
        else if (s.p.mode === 'restar') box.append(h('p', { class: 'tip' }, 'Al primer objeto del grupo (el de más abajo en la lista) se le restan los demás.'));
      } else if (s.type === 'text' && ((key === 'radioC' && !['arriba', 'abajo'].includes(s.p.curva)) || (['trazo', 'desde', 'sepTrazo'].includes(key) && s.p.curva !== 'trazo') || (key === 'espaciado' && (s.p.curva || 'no') === 'no'))) {
        continue;
      } else if (kind === 'shape') {
        const sl = h('select', { 'aria-label': label }, h('option', { value: '' }, 'Elige una figura…'));
        for (const o2 of allShapes()) if (o2.id !== s.id && o2.type !== 'text') sl.append(h('option', { value: o2.id }, o2.name));
        sl.value = s.p[key] || '';
        sl.addEventListener('change', () => { s.p[key] = sl.value; checkpoint(); fullRender(); });
        box.append(propRow(label, sl));
        if (!s.p[key]) box.append(h('p', { class: 'tip' }, 'Dibuja antes una línea, una curva (Pluma) o una figura, y elígela aquí: el texto sigue su recorrido.'));
      } else if (kind === 'font') {
        const sl = h('select', { 'aria-label': label });
        for (const f of FONTS) sl.append(h('option', { value: f.id, style: f.id === 'arial' ? null : `font-family:${fontCss(f.id)}` }, f.name));
        const own = Object.entries(doc.assets || {}).filter(([, a]) => a.kind === 'font');
        if (own.length) {
          const g = h('optgroup', { label: 'Mis tipografías' });
          for (const [id, a] of own) g.append(h('option', { value: id }, a.name));
          sl.append(g);
        }
        sl.append(h('option', { value: '__upload' }, '＋ Cargar tipografía propia (.ttf / .otf)…'));
        sl.value = s.p[key] || 'arial';
        const sampleText = String((key === 'fuente' ? s.p.texto : key === 'asaFuente' ? s.p.asaTexto : s.p.grabadoTexto) || 'Evergreen Love').replace(/\{\{nombre\}\}/g, 'María');
        const sample = h('div', { class: 'font-sample', style: `font-family:${fontCss(s.p[key])}` }, sampleText.slice(0, 40));
        sl.addEventListener('change', () => {
          if (sl.value === '__upload') {
            sl.value = s.p[key] || 'arial';
            pickFont(id => { s.p[key] = id; checkpoint(); fullRender(); });
            return;
          }
          s.p[key] = sl.value;
          loadFont(sl.value);
          checkpoint(); fullRender();
        });
        loadFont(s.p[key]);
        box.append(propRow(label, sl), sample);
      } else if (kind === 'text') {
        const inp = h('input', { value: s.p[key] ?? '', spellcheck: 'false', 'data-key': key, 'aria-label': label, placeholder: key === 'grabadoTexto' ? 'Ej.: Evergreen Love' : null });
        inp.addEventListener('input', () => { s.p[key] = inp.value; liveRender(); });
        inp.addEventListener('change', checkpoint);
        // Botón para poner {{nombre}} (para Nombres por lote) sin escribirlo
        const nameBtn = ['texto', 'grabadoTexto', 'asaTexto'].includes(key) ? h('button', {
          class: 'name-chip', type: 'button', title: 'Pone {{nombre}} en este texto: se reemplaza por cada nombre de la lista en "Nombres por lote"',
          onclick: () => {
            const v = inp.value, start = inp.selectionStart ?? v.length, end = inp.selectionEnd ?? v.length;
            // Si el texto es el de ejemplo, se reemplaza todo; si no, se inserta donde está el cursor
            const before = v.slice(0, start), after = v.slice(end);
            const next = (!v || v === 'Evergreen' || (start === 0 && end === v.length)) ? BATCH_MARKER
              : before + (before && !/\s$/.test(before) ? ' ' : '') + BATCH_MARKER + (after && !/^\s/.test(after) ? ' ' : '') + after;
            inp.value = next; s.p[key] = next;
            checkpoint(); liveRender();
            inp.focus();
            msg('Listo: {{nombre}} se cambiará por cada nombre de tu lista en "Nombres por lote".');
          },
        }, '{{nombre}}') : null;
        box.append(propRow(label, inp, null, nameBtn));
        if (key === 'grabadoTexto' && s.p.cajon === 'si' && Math.round(num(s, 'nCaj', 1)) > 1) {
          box.append(h('p', { class: 'tip' }, 'Un nombre por cajón (de arriba a abajo): sepáralos con ', h('code', {}, '|'), ', por ejemplo ', h('code', {}, 'Hilos | Botones | Agujas'), '.'));
        }
      } else {
        const row = exprRow(s, key, label);
        if (s.type === 'box' && key === 'nCaj') row.querySelector('input').addEventListener('change', () => fullRender());
        if (key === 'redond') row.querySelector('input').placeholder = '0 (sin redondeo)';
        if (s.type === 'taper' && key === 'bandaAnillo') row.querySelector('input').placeholder = 'auto (14 mm)';
        if (s.type === 'taper' && key === 'nAnillos') row.querySelector('input').addEventListener('change', () => fullRender());
        if (s.type === 'box' && key === 'holguraC') row.querySelector('input').placeholder = 'auto (1 mm por lado)';
        if (s.type === 'box' && key === 'grabadoTam') row.querySelector('input').placeholder = 'auto';
        box.append(row);
        if (s.type === 'box' && key === 'nAlto') box.append(h('p', { class: 'tip', id: 'fingerTip' }));
        if (s.type === 'panel' && key === 'nV') box.append(h('p', { class: 'tip', id: 'fingerTip' }));
        if (s.type === 'box' && key === 'pared' && s.p.pared === 'si') box.append(h('p', { class: 'tip' }, 'La bandeja se arma "acostada": el fondo es la pared que se cuelga y el frente queda abierto. Las columnas y filas forman los compartimentos.'));
      }
    }

    // Contorno y repetición
    box.append(h('div', { class: 'insp-sub' }, canOffset(s) ? 'Contorno y repetición' : 'Repetición'));
    if (canOffset(s)) {
      box.append(exprRow(s, 'off', 'Contorno ±'));
      if (!CL) box.append(h('p', { class: 'tip' }, 'No se encontró lib/clipper.js: el contorno está desactivado.'));
    }
    if (!TYPES[s.type].open || s.type === 'hinge') {
      box.append(exprRow(s, 'puentes', 'Puentes (cantidad)'), exprRow(s, 'puenteAncho', 'Ancho de cada puente'));
      if (s.op === 'corte' && Math.round(num(s, 'puentes', 0) || 0) > 0) box.append(h('p', { class: 'tip' }, 'Los puentes son tramos del contorno que el láser no corta, para que la pieza no se mueva. Se rompen con la mano o con un cuchillo. En madera fina usa 3 o 4 puentes de 1 a 2 mm.'));
    }
    box.append(propRow('Repetir', selectEl(REP_OPTS, s.p.rep || 'no', 'Repetir', v => {
      s.p.rep = v; repDefaults(s, v); checkpoint(); fullRender();
    })));
    for (const [key, label] of REP_FIELDS[s.p.rep] || []) box.append(exprRow(s, key, label));

    if (s.type === 'box') { updateCompTip(s); updateFingerTip(s); }
    if (s.type === 'panel') updateFingerTip(s);
    if (s.type === 'text') {
      box.append(h('div', { class: 'insp-sub' }, 'Letras'),
        ...(textArcInfo(s) ? [
          h('p', { class: 'tip' }, `Arco de ${fmt(textArcInfo(s).arcDeg, 0)}°. Jala las flechas ↕ de los extremos del texto (en el lienzo) o usa los botones.`),
          h('div', { class: 'btn-grid' },
            h('button', { onclick: () => bendText(s, 0.8), title: 'Cierra la curva: el radio baja' }, '⌒ Encorvar más'),
            h('button', { onclick: () => bendText(s, 1.25), title: 'Abre la curva: el radio sube' }, '⌣ Encorvar menos'))] : []),
        h('button', { class: 'wide', onclick: () => withFonts(() => openWeldTool(s)), title: 'Une las letras en un solo contorno (cursivas, nombres para llaveros)' }, 'Soldar letras…'),
        h('p', { class: 'tip' }, 'Funciona con las tipografías de la lista (no con Arial del sistema). Convierte el texto en curvas: después ya no se puede cambiar el texto.'));
    }
    if (s.type === 'import') {
      const a = doc.assets && doc.assets[s.p.asset];
      if (a) {
        const pieces = a.kind === 'vector' ? splitPieces(a.polys).length : 1;
        box.append(h('p', { class: 'tip' }, `${a.name} · ${a.kind === 'image' ? 'imagen para grabar' : `${a.polys.length} trazo(s)`}.`
          + (a.kind === 'vector' ? ' Puedes combinarlo con otras figuras (Unir/Restar), darle contorno o repetirlo.' : '')));
        if (a.kind === 'vector' && pieces > 1) {
          box.append(h('button', { class: 'wide', onclick: () => explodeImport(s) }, `Separar en ${pieces} piezas (cada una con sus agujeros)`));
        }
        if (a.kind === 'vector' && pieces === 1) box.append(h('button', { class: 'wide', title: 'Suma una medida al ancho o al alto sin deformar dedos ni ranuras', onclick: () => openStretchDialog(s) }, 'Agrandar sumando una medida…'));
        if (a.kind === 'vector' && pieces >= 4 && pieces <= 40) {
          box.append(h('button', { class: 'primary wide', title: 'Separa el archivo en piezas y te deja elegir qué cara es cada una para verlas montadas', onclick: () => openAssembleDialog([s]) }, 'Armar como caja en 3D…'));
        }
        if (a.kind === 'vector' && a.polys.length > 1 && a.polys.length <= 300) {
          box.append(h('button', { class: 'wide', onclick: () => explodeImport(s, true) }, `Separar cada trazo (${a.polys.length})`));
        }
        if (a.kind === 'vector') box.append(...importOpsSection(s, a));
        if (a.kind === 'image') {
          box.append(h('div', { class: 'insp-sub' }, 'Editar la imagen'),
            h('div', { class: 'btn-grid' },
              h('button', { class: 'primary', onclick: () => openBgTool(s), title: 'Quita el fondo por color o con un pincel' }, 'Quitar fondo…'),
              h('button', { class: 'primary', onclick: () => openTraceTool(s), title: 'Convierte la imagen en contornos que se pueden cortar o grabar' }, 'Vectorizar…'),
              h('button', { class: 'primary', onclick: () => openCropTool(s), title: 'Recorta la imagen con un recuadro' }, 'Recortar…'),
              h('button', { class: 'primary', onclick: () => openAdjustTool(s), title: 'Brillo, contraste, blanco y negro, puntos (para fotos), voltear, girar, fondo transparente y recorte de márgenes' }, 'Ajustar para grabar…')));
        }
        if (a.realW) box.append(h('button', { class: 'wide', onclick: () => { s.p.w = fmt(a.realW / unitMM); s.p.prop = 'si'; checkpoint(); fullRender(); } }, 'Volver al tamaño original'));
      }
    }
    if (s.type === 'box' && s.p.cajon === 'si') {
      const m = boxModel(s, true);
      box.append(h('p', { class: 'tip', id: 'drawerTip' }, m
        ? (m.drawer.n > 1 ? `${m.drawer.n} cajones. ` : '') + `Cada cajón por dentro: ${fmt((m.drawer.Wd - 2 * m.t) / unitMM, isInch() ? 3 : 1)} × ${fmt((m.drawer.Dd - 2 * m.t) / unitMM, isInch() ? 3 : 1)} × ${fmt((m.drawer.Hd - m.t) / unitMM, isInch() ? 3 : 1)} ${unitLabel()} (ancho × fondo × alto). El frente decorativo se pega al frente del cajón.`
        : 'Las medidas no alcanzan para el cajón: agranda la caja o baja la holgura.'));
    }
    if (s.type === 'taper' || s.type === 'cone' || s.type === 'planter') {
      box.append(h('p', { class: 'tip', id: 'shapeTip' }));
      updateShapeTip(s);
      box.append(h('button', { class: 'primary wide', onclick: () => open3D(s.id) }, s.type === 'cone' ? 'Ver cono armado en 3D' : s.type === 'planter' ? 'Ver la maceta armada en 3D' : 'Ver caja armada en 3D'));
    }
    if (s.type === 'basket') {
      box.append(h('p', { class: 'tip', id: 'basketTip' }));
      updateBasketTip(s);
      box.append(h('button', { class: 'primary wide', onclick: () => open3D(s.id) }, 'Ver canasta armada en 3D'));
    }
    if (s.type === 'box') {
      box.append(h('button', { class: 'primary wide', onclick: () => open3D(s.id) }, 'Ver caja armada en 3D'));
      if (!boxModel(s)) box.append(h('p', { class: 'tip err-tip' }, 'Revisa las medidas: la caja debe ser más grande que dos veces el grosor.'));
    }
    if (SEPARABLE.has(s.type)) box.append(h('p', { class: 'tip' }, 'Desagrupar convierte cada pieza en un objeto independiente (con sus agujeros, bisagra y grabado) para moverla o editarla por separado. Después ya no cambian con los parámetros; puedes volver con Deshacer.'));
    const list = listOf(s.id), idx = list.indexOf(s);
    box.append(h('div', { class: 'insp-actions' },
      h('button', { onclick: duplicateSel }, 'Duplicar'),
      h('button', { onclick: () => toggleLayer(s, 'hidden'), title: 'Oculta la figura: no se ve ni se exporta' }, s.hidden ? 'Mostrar' : 'Ocultar'),
      h('button', { onclick: () => toggleLayer(s, 'locked'), title: 'Bloquea la figura: no se puede mover por accidente' }, s.locked ? 'Desbloquear' : 'Bloquear'),
      s.type === 'group' || SEPARABLE.has(s.type) ? h('button', { onclick: ungroupSel, title: 'Convierte cada pieza en un objeto independiente (Ctrl+Shift+G)' }, 'Desagrupar') : null,
      h('button', { class: 'icon-btn', title: 'Subir en la lista (queda encima)', 'aria-label': 'Subir', disabled: idx >= list.length - 1 ? '' : null, onclick: () => reorder(1) }, '↑'),
      h('button', { class: 'icon-btn', title: 'Bajar en la lista (queda debajo)', 'aria-label': 'Bajar', disabled: idx <= 0 ? '' : null, onclick: () => reorder(-1) }, '↓'),
      h('button', { class: 'danger', onclick: deleteSel }, 'Eliminar')));
    if (!shapes[0].from || true) { const al = sheetPositionSection(); box.append(...al); }
  }

  // Cantidad de dedos equivalente al ancho de dedo actual (para que al cambiar de modo la caja no cambie)
  function fingerDefaults(s) {
    const fw = len(s, 'dedo', 10);
    const n = mm => { let k = fw > 0 ? Math.floor(mm / fw) : 1; if (k < 1) k = 1; if (k % 2 === 0) k--; return String((k + 1) / 2); };
    const W = len(s, 'ancho', 100), D = len(s, 'profundo', 80), H = len(s, 'alto', 60);
    if (!s.p.nAncho) s.p.nAncho = n(W);
    if (!s.p.nProf) s.p.nProf = n(D);
    if (!s.p.nAlto) s.p.nAlto = n(H);
  }
  // Panel suelto: misma cantidad de dedos que con el ancho de dedo actual
  function panelFingerDefaults(s) {
    const fw = len(s, 'dedo', 10);
    const n = mm => { let k = fw > 0 ? Math.floor(mm / fw) : 1; if (k < 1) k = 1; if (k % 2 === 0) k--; return String((k + 1) / 2); };
    if (!s.p.nH) s.p.nH = n(Math.abs(len(s, 'w')));
    if (!s.p.nV) s.p.nV = n(Math.abs(len(s, 'h')));
  }
  // Muestra cuánto mide cada dedo con la cantidad elegida
  function updateFingerTip(s) {
    const el = $('#fingerTip');
    if (!el) return;
    if (s.type === 'panel') {
      const seg = k => 2 * Math.max(1, Math.round(num(s, k, 3)) || 1) - 1;
      const u = v => fmt(v / unitMM, isInch() ? 3 : 1);
      el.textContent = `Cada dedo mide ≈ ${u(Math.abs(len(s, 'w')) / seg('nH'))} ${unitLabel()} arriba y abajo, y ${u(Math.abs(len(s, 'h')) / seg('nV'))} a los lados. Para que encaje con otra pieza, usa la misma cantidad en el borde que se une.`;
      return;
    }
    const m = boxModel(s, true);
    if (!m) { el.textContent = ''; return; }
    const u = v => fmt(v / unitMM, isInch() ? 3 : 1);
    const seg = k => 2 * Math.max(1, Math.round(num(s, k, 3)) || 1) - 1;
    const W = m.drawer ? m.W : m.W, D = m.D, H = m.H;
    el.textContent = `Cada dedo mide ≈ ${u(W / seg('nAncho'))} ${unitLabel()} a lo ancho, ${u(D / seg('nProf'))} a lo profundo y ${u(H / seg('nAlto'))} a lo alto.`;
  }

  function updateShapeTip(s) {
    const el = $('#shapeTip');
    if (!el) return;
    const m = modelOf(s, true);
    el.classList.toggle('err-tip', !m);
    const u = v => fmt(v / unitMM, isInch() ? 3 : 1);
    if (!m) { el.textContent = s.type === 'planter' ? 'Revisa las medidas: el diámetro debe ser al menos 12 veces el grosor y el alto mayor que 6 grosores.' : s.type === 'cone' ? 'Revisa las medidas: usa dos diámetros distintos (al menos 2 mm de diferencia) y un alto mayor que el grosor.' : 'Las medidas no alcanzan: cada lado debe ser mayor que 4 veces el grosor.'; return; }
    if (s.type === 'planter') {
      const p = m.planter, wl = p.L, over = wl > doc.sheet.w ? ` Ojo: la pared mide ${u(wl)} ${unitLabel()} de largo y la cama de la máquina ${u(doc.sheet.w)}: reduce el diámetro.` : '';
      el.textContent = `La pared (${u(wl)} ${unitLabel()} de largo) se curva sola alrededor de la base y se cierra con ${s.p.cierre === 'dedos' ? 'dedos' : 'rompecabezas'}; la base entra por ${p.nTab} muescas (${m.panels.some(q => q.name.startsWith('Refuerzo')) ? 'más un disco de refuerzo pegado encima' : 'sin refuerzo'})`
        + (p.rings.length ? ` y ${p.rings.length} aro(s) cruzan la pared por ranuras.` : '.') + ' Una vez cerrada no se desarma. Pega con cola de madera el cierre y la base.' + over;
      return;
    }
    const tp = m.taper;
    el.textContent = s.type === 'taper'
      ? `Inclinación de las paredes: ${fmt(Math.abs(tp.angW), 1)}° a los lados y ${fmt(Math.abs(tp.angD), 1)}° al frente y atrás. `
        + (!tp.corners && !tp.baseF ? 'Se arma pegando: las paredes se apoyan sobre la base y el pegamento rellena las rendijas. Para reforzarla, elige dedos o agrega anillos.'
          : `${tp.corners === 4 ? 'Las 4 esquinas inclinadas llevan' : tp.corners ? `${tp.corners} esquina(s) llevan` : 'Ninguna esquina lleva'} ${(tp.nSeg + 1) / 2} dedos`
            + (tp.baseF ? ' y la base se une a las paredes con pestañas' : tp.corners ? ' (la base va pegada)' : '') + '.')
        + (tp.nRings ? ` ${tp.nRings} anillo(s) de refuerzo cruzan las paredes por ranuras.` : '')
      : `La pared se corta como un abanico de ${fmt(m.cone.theta / DEG, 0)}° y radio ${u(m.cone.Aout)} ${unitLabel()}. Enróllala siguiendo las líneas de la bisagra, cierra con las pestañas y pega la base por dentro.`;
  }
  function updateBasketTip(s) {
    const el = $('#basketTip');
    if (!el) return;
    const m = basketModel(s, true);
    el.classList.toggle('err-tip', !m);
    el.textContent = m
      ? `${m.basket.N} tablillas de ${fmt(m.basket.sw / unitMM, isInch() ? 3 : 1)} ${unitLabel()} de ancho. Las ranuras miden lo mismo que el grosor, así que siempre encajan con tu madera.`
      : 'Las medidas no alcanzan: usa menos tablillas, menos separación o una canasta más grande.';
  }

  /* ----- Escalar varias piezas juntas ----- */
  const SCALE_POS_X = ['x', 'x2', 'repCx'], SCALE_POS_Y = ['y', 'y2', 'repCy'];
  const SCALE_SIZE = ['w', 'h', 'r', 'd', 'redond', 'tam', 'repDx', 'repDy', 'largo', 'puente', 'paso'];
  // Las cajas escalan solo sus medidas (ancho, alto…); el grosor de la madera, el dedo y el kerf no cambian
  const SCALE_BOX_SIZE = {
    box: ['ancho', 'profundo', 'alto', 'divH', 'grabadoTam', 'logoTam'],
    taper: ['ancho', 'prof', 'anchoArr', 'largoArr', 'alto', 'bandaAnillo'],
    cone: ['d', 'dArr', 'alto', 'largo'],
    planter: ['d', 'alto'],
    basket: ['ancho', 'alto', 'profundo', 'radio', 'asaAlto', 'asaArco', 'asaAncho', 'marco'],
  };
  const SCALABLE = new Set(['group', 'import', 'rect', 'circle', 'polygon', 'line', 'text', 'hinge', ...Object.keys(SCALE_BOX_SIZE)]);

  // Corte, grabado y marcado dentro de una misma imagen: cambia la operación de cada grupo de trazos o separa contorno e interior
  function importOpsSection(s, a) {
    const cnt = {};
    for (const pl of a.polys) { const o = pl.op || 'corte'; cnt[o] = (cnt[o] || 0) + 1; }
    for (const t of a.texts || []) { const o = t.op || 'grabado'; cnt[o] = (cnt[o] || 0) + 1; }
    const apply = fn => { fn(); const ops = new Set([...a.polys.map(p => p.op || 'corte'), ...(a.texts || []).map(t => t.op || 'grabado')]); s.op = ops.size === 1 ? [...ops][0] : 'archivo'; checkpoint(); fullRender(); };
    const rows = Object.entries(cnt).map(([op, n]) => propRow(`${OPS[op] || op} (${n})`, selectEl(OPS, op, 'Cambiar ' + op, v => apply(() => {
      for (const pl of a.polys) if ((pl.op || 'corte') === op) pl.op = v;
      for (const t of a.texts || []) if ((t.op || 'grabado') === op) t.op = v;
    }))));
    const setAll = op => apply(() => { for (const pl of a.polys) pl.op = op; for (const t of a.texts || []) t.op = op; });
    const closed = a.polys.filter(p => p.closed && p.pts.length >= 3);
    const outerCutInnerEngrave = () => apply(() => {
      for (const pl of a.polys) {
        const inner = pl.closed && closed.some(q => q !== pl && inPoly(pl.pts[0], q.pts));
        pl.op = pl.closed && !inner ? 'corte' : 'grabado';
      }
      for (const t of a.texts || []) t.op = 'grabado';
    });
    const boxShape = allShapes().find(x => x.type === 'box');
    return [
      h('div', { class: 'insp-sub' }, 'Corte y grabado en esta imagen'),
      h('p', { class: 'tip' }, 'Cada grupo de trazos puede tener su propia operación. Cambia el grupo con la lista, o usa un atajo:'),
      ...rows,
      h('div', { class: 'btn-grid' },
        h('button', { onclick: outerCutInnerEngrave, title: 'El contorno exterior de cada pieza se corta y todo lo de adentro se graba' }, 'Contorno = corte, adentro = grabado'),
        h('button', { onclick: () => setAll('grabado') }, 'Todo grabado'),
        h('button', { onclick: () => setAll('corte') }, 'Todo corte')),
      boxShape ? h('button', { class: 'wide primary', title: 'Graba esta imagen en una cara de la caja y la abre en 3D para que veas cómo queda', onclick: () => {
        boxShape.p.grabadoLogo = s.p.asset; boxShape.p.grabadoEn = boxShape.p.grabadoEn || 'auto';
        s.hidden = true; sel = new Set([boxShape.id]); checkpoint(); fullRender(); open3D(boxShape.id);
        msg('Imagen puesta como grabado de la caja. Cambia la cara en «Grabado (nombre o logo)». Para quitarla usa «Quitar» ahí.');
      } }, `Ponerla en la caja «${boxShape.name}» y verla en 3D`) : null,
    ].filter(Boolean);
  }

  function scaleSection(shapes) {
    const ok = shapes.filter(s => SCALABLE.has(s.type));
    if (!ok.length) return [];
    const pct = h('input', { value: '100', type: 'number', min: '1', step: 'any', 'aria-label': 'Escala en porcentaje' });
    const hasParam = doc.params.some(p => p.name === 'escala');
    // Tamaño deseado: se escribe el ancho o el alto que debe medir TODO lo elegido y se ajusta manteniendo la proporción
    evaluateAll();
    const bb0 = unionBox(ok.map(s => { const r = evalCache.get(s.id); return r && r.bbox; }));
    const sizeRows = [];
    if (bb0 && bb0.w > 0 && bb0.h > 0) {
      const u = v => fmt(v / unitMM, 3);
      const wIn = h('input', { value: u(bb0.w), type: 'number', min: '0', step: 'any', 'aria-label': 'Ancho deseado' });
      const hIn = h('input', { value: u(bb0.h), type: 'number', min: '0', step: 'any', 'aria-label': 'Alto deseado' });
      wIn.addEventListener('input', () => { const v = parseFloat(wIn.value); if (v > 0) hIn.value = u(v * unitMM * bb0.h / bb0.w); });
      hIn.addEventListener('input', () => { const v = parseFloat(hIn.value); if (v > 0) wIn.value = u(v * unitMM * bb0.w / bb0.h); });
      const apply = h('button', { class: 'primary wide', title: 'Ajusta todo lo elegido para que mida el ancho y el alto escritos (mantiene la proporción)', onclick: () => {
        const v = parseFloat(wIn.value);
        if (!(v > 0)) { msg('Escribe el ancho o el alto que quieres.'); return; }
        scaleShapes(ok, v * unitMM / bb0.w * 100);
      } }, 'Poner este tamaño');
      sizeRows.push(
        h('div', { class: 'insp-sub' }, 'Tamaño que quieres (todo lo elegido junto)'),
        propRow(`Ancho (${unitLabel()})`, wIn),
        propRow(`Alto (${unitLabel()})`, hIn),
        apply,
        h('p', { class: 'tip' }, `Ahora mide ${u(bb0.w)} × ${u(bb0.h)} ${unitLabel()}. Escribe el ancho o el alto y el otro se calcula solo, sin deformar.`));
    }
    return [
      ...sizeRows,
      h('div', { class: 'insp-sub' }, 'Tamaño de todo lo seleccionado'),
      propRow('Escala %', pct),
      h('div', { class: 'btn-grid' },
        h('button', { title: 'Cambia el tamaño de todas las piezas a la vez, manteniendo sus posiciones', onclick: () => scaleShapes(ok, parseFloat(pct.value)) }, 'Escalar juntas'),
        h('button', { title: 'Conecta las piezas al parámetro "escala": cambias ese número y todo se ajusta a la vez', onclick: () => linkScale(ok) }, hasParam ? 'Vincular a "escala"' : 'Crear parámetro "escala"')),
      h('p', { class: 'tip' }, 'Ojo: en figuras sueltas y piezas importadas también cambian las ranuras (madera de 3 mm al 150 % = 4.5 mm). Las cajas de plantilla solo cambian sus medidas y conservan el grosor de tu madera.'
       ),
    ];
  }

  // ¿El parámetro es un número que solo usan estas figuras en sus medidas de tamaño? Entonces se puede escalar el parámetro mismo.
  function paramOnlyFor(name, shapes) {
    const q = doc.params.find(x => x.name === name);
    if (!q || !isNumeric(q.expr)) return false;
    const uses = v => wordRe(name).test(String(v));
    if (doc.params.some(o => o !== q && uses(o.expr))) return false;
    for (const sh of allShapes()) {
      const keys = new Set(shapes.includes(sh) ? SCALE_BOX_SIZE[sh.type] || [] : []);
      for (const [k, v] of Object.entries(sh.p)) { if (NON_EXPR.has(k)) continue; if (uses(v) && !(keys.has(k) && String(v).trim() === name)) return false; }
    }
    return true;
  }
  // Pone en los cuadros de Propiedades los valores nuevos mientras se estira la pieza
  function syncPropInputs() {
    const objs = [...sel].map(byId).filter(Boolean);
    if (objs.length !== 1) return;
    const s = objs[0];
    for (const inp of document.querySelectorAll('#inspector input[data-key]')) {
      if (document.activeElement === inp) continue;
      const v = s.p[inp.dataset.key];
      if (v !== undefined && inp.value !== String(v)) inp.value = String(v);
    }
  }
  function syncParamInputs() {
    const rows = document.querySelectorAll('#params .pexpr');
    doc.params.forEach((p, i) => { if (rows[i] && rows[i].value !== p.expr) rows[i].value = p.expr; });
  }

  // Aplica a cada medida: posiciones respecto a la esquina (X0, Y0) de la selección; tamaños multiplicados.
  function rewriteScale(shapes, factorText, X0, Y0, kNum) {
    const mul = (e, v) => factorText ? `${e} * ${factorText}` : fmt(v * kNum);
    const pos = (e, o) => {
      if (e === undefined || e === '') return e;
      if (isNumeric(e)) { const d = parseFloat(e) - o; return factorText ? `${fmt(o)} + ${fmt(d)} * ${factorText}` : fmt(o + d * kNum); }
      return `${fmt(o)} + ((${e}) - ${fmt(o)}) * ${factorText || fmt(kNum)}`;
    };
    const size = e => {
      if (e === undefined || e === '') return e;
      if (isNumeric(e)) return mul(fmt(parseFloat(e)), parseFloat(e));
      return `(${e}) * ${factorText || fmt(kNum)}`;
    };
    const scaledParams = new Set();
    for (const s of shapes) {
      // Grupo: sus piezas están medidas desde la esquina del grupo, así que se escalan desde (0, 0)
      if (s.type === 'group' && s.children && s.children.length) rewriteScale(s.children, factorText, 0, 0, kNum);
      for (const key of SCALE_POS_X) if (key in s.p) s.p[key] = pos(s.p[key], X0);
      for (const key of SCALE_POS_Y) if (key in s.p) s.p[key] = pos(s.p[key], Y0);
      for (const key of SCALE_BOX_SIZE[s.type] || SCALE_SIZE) {
        if (!(key in s.p) || String(s.p[key]).trim() === '') continue;
        // Si la medida es un parámetro propio de esta figura, se cambia el número del parámetro (así se ve en la lista de Parámetros)
        const nm = String(s.p[key]).trim();
        if (!factorText && SCALE_BOX_SIZE[s.type] && paramOnlyFor(nm, shapes)) { scaledParams.add(nm); continue; }
        s.p[key] = size(s.p[key]);
      }
    }
    for (const nm of scaledParams) { const q = doc.params.find(x => x.name === nm); q.expr = fmt(parseFloat(q.expr) * kNum); }
  }
  function selectionCorner(shapes) {
    evaluateParams(); evaluateAll();
    const b = unionBox(shapes.map(s => bboxOfItems(worldCache.get(s.id) || [])));
    return b ? [b.x / unitMM, b.y / unitMM] : null;
  }
  function scaleShapes(shapes, pct) {
    if (!(pct > 0)) { msg('Escribe un porcentaje mayor que 0.'); return; }
    const c = selectionCorner(shapes);
    if (!c) return;
    rewriteScale(shapes, null, c[0], c[1], pct / 100);
    checkpoint(); fullRender();
    msg(`${shapes.length} ${shapes.length === 1 ? 'figura escalada' : 'figuras escaladas'} al ${fmt(pct)} %.`);
  }
  // Conecta las piezas a "escala" (en %) sin cambiar su tamaño actual; luego basta con cambiar ese parámetro.
  function linkScale(shapes) {
    const c = selectionCorner(shapes);
    if (!c) return;
    let p = doc.params.find(q => q.name === 'escala');
    if (!p) { p = { name: 'escala', expr: '100' }; doc.params.unshift(p); }
    const cur = (vars.escala > 0 ? vars.escala : 100) / 100;
    // Se toma el tamaño actual como si fuera el de "escala" actual, para que nada salte al vincular
    if (Math.abs(cur - 1) > 1e-9) rewriteScale(shapes, null, c[0], c[1], 1 / cur);
    rewriteScale(shapes, 'escala / 100', c[0], c[1], 1);
    checkpoint(); fullRender();
    msg(`${shapes.length} piezas conectadas al parámetro "escala" (arriba en Parámetros). Cambia 100 por 120, 80… y todo se ajusta a la vez.`);
    const inp = [...document.querySelectorAll('#params .pname')].find(i => i.value === 'escala');
    if (inp) { const ex = inp.parentElement.querySelector('.pexpr'); if (ex) { ex.focus(); ex.select(); } }
  }

  // Caja cónica: solo se muestran los campos de dedos y anillos que aplican según las opciones
  function taperFieldHidden(s, key) {
    const joint = s.p.uniones || 'planas', byCount = s.p.dedoModo === 'cantidad';
    if (['cFI', 'cFD', 'cAI', 'cAD', 'baseDedos'].includes(key)) return joint !== 'custom';
    const baseOn = joint === 'dedos' || (joint === 'custom' && s.p.baseDedos !== 'no');
    if (key === 'dedoModo') return joint === 'planas';
    if (key === 'dedo') return joint === 'planas' || byCount;
    if (key === 'nEsq') return joint === 'planas' || !byCount;
    if (key === 'nBaseT') return !baseOn || !byCount;
    if (key === 'bandaAnillo') return !(Math.round(num(s, 'nAnillos', 0)) > 0);
    if (key === 'grosorCub' || key === 'cubiertaCaras' || key === 'cubiertaLargas' || key === 'margenCub') return s.p.cubierta !== 'si';
    return false;
  }
  // En modo bandeja de pared los nombres de las medidas cambian (la caja "acostada")
  function boxLabel(s, key, label) {
    if (s.type === 'polygon' && s.p.forma === 'estrella' && key === 'n') return 'Puntas';
    if (s.type !== 'box' || s.p.pared !== 'si') return label;
    return ({ ancho: 'Ancho', profundo: 'Alto de la bandeja', alto: 'Fondo (profundidad)', divX: 'Columnas', divZ: 'Filas', divH: 'Fondo de las divisiones' })[key] || label;
  }
  // Campos de la caja que no aplican según las opciones elegidas
  function boxFieldHidden(s, key) {
    if (key === 'colgar') return s.p.pared !== 'si';
    if (key === 'grosorCub' || key === 'cubiertaCaras' || key === 'cubiertaLargas') return s.p.cubierta !== 'si';
    if (s.p.pared === 'si' && ['tapa', 'cajon', 'nCaj', 'holguraC', 'borde', 'holgura', 'agarre'].includes(key)) return true;
    const drawer = s.p.cajon === 'si';
    if (key === 'holguraC' || key === 'nCaj') return !drawer;
    const planas = s.p.uniones === 'planas', byCount = s.p.dedoModo === 'cantidad';
    if (key === 'dedoModo') return planas;
    if (key === 'nAncho' || key === 'nProf' || key === 'nAlto') return planas || !byCount;
    if (key === 'dedo') return planas || byCount;
    if (drawer && key === 'tapa') return true;
    if (key === 'lengua') return drawer || !(s.p.tapa === 'bisagra' || s.p.tapa === 'pivote' || s.p.tapa === 'pivoteLengua');
    if (key === 'tapaCub') return drawer || s.p.tapa !== 'bisagra';
    if (key === 'bvAncho' || key === 'bvLargo' || key === 'bvPuente' || key === 'bvPaso') return drawer || !(s.p.tapa === 'vivo' || s.p.tapa === 'libro');
    if (key === 'grosorTapaCub') return drawer || s.p.tapa !== 'bisagra' || s.p.tapaCub === 'no';
    if (key === 'holgura') return drawer || !(s.p.tapa === 'deslizante' || s.p.tapa === 'bisagra' || s.p.tapa === 'pivote');
    if (key === 'borde') return drawer || s.p.tapa !== 'deslizante';
    if (key === 'agarre') return !(drawer || s.p.tapa === 'deslizante');
    return false;
  }

  // Medida de cada compartimento (espacio libre adentro)
  function updateCompTip(s) {
    const el = $('#compTip');
    if (!el) return;
    const m = boxModel(s, true);
    if (!m) { el.textContent = 'Las divisiones no caben: prueba con menos compartimentos o una caja más grande.'; el.classList.add('err-tip'); return; }
    el.classList.remove('err-tip');
    const nx = Math.max(1, Math.round(num(s, 'divX', 1))), nz = Math.max(1, Math.round(num(s, 'divZ', 1)));
    const W = m.drawer ? m.drawer.Wd : m.W, D = m.drawer ? m.drawer.Dd : m.D;
    const cx = (W - 2 * m.t - (nx - 1) * m.t) / nx, cz = (D - 2 * m.t - (nz - 1) * m.t) / nz;
    const u = v => fmt(v / unitMM, isInch() ? 3 : 1);
    el.textContent = (m.drawer ? 'Dentro del cajón: c' : 'C') + `ada compartimento mide ${u(cx)} × ${u(cz)} ${unitLabel()} por dentro.` + (m.fingers ? ' Las divisiones llevan pestañas que entran en la base.' : '');
  }

  function refreshHints() {
    const dimless = dimensionlessParams();
    for (const el of document.querySelectorAll('[data-hint]')) {
      const key = el.dataset.hint;
      let text = '', err = '';
      if (key.startsWith('p:')) {
        const p = doc.params[+key.slice(2)];
        if (!p) continue;
        if (paramErrors[p.name] || vars[p.name] === undefined) err = paramErrors[p.name] || 'error';
        else {
          text = fmt(vars[p.name], 3);
          el.dataset.alt = dimless.has(p.name) ? '' : otherUnit(vars[p.name]);
        }
      } else {
        const [, id, k] = key.split(':');
        const s = byId(id);
        if (!s) continue;
        const e = s.p[k] ?? '';
        if (String(e).trim() === '') { text = ''; }
        else {
          try {
            const v = evalExpr(e, vars);
            const parts = [];
            if (!isNumeric(e)) parts.push('= ' + fmt(v, 3) + (isLengthKey(k) ? ' ' + unitLabel() : ''));
            if (isLengthKey(k)) parts.push(otherUnit(v));
            text = parts.join(' · ');
          } catch (ex) { err = ex.message; }
        }
      }
      el.textContent = err ? '⚠ ' + err : text;
      el.title = err || el.dataset.alt || '';
      el.classList.toggle('err', !!err);
      const input = el.parentElement.querySelector('input') || el.previousElementSibling;
      if (input && input.tagName === 'INPUT') input.classList.toggle('invalid', !!err);
    }
  }

  // ¿La fórmula suma o resta un número sin unidad? (ej. "ancho + 5") — ese número no se convierte.
  const addsBareNumber = e => typeof e === 'string' && !isNumeric(e) &&
    /(^|[-+])\s*\d+\.?\d*\s*($|[-+)])/.test(e.replace(/\d+\.?\d*\s*(\/\s*\d+\.?\d*\s*)?(mm|cm|in|pulg|")/g, 'U'));

  // Cambia la unidad del documento y convierte las medidas escritas como números.
  function setUnits(u) {
    if (u === doc.units || !UNIT_MM[u]) return;
    const f = UNIT_MM[doc.units] / UNIT_MM[u];
    const dec = u === 'in' ? 5 : 3;
    const conv = e => typeof e === 'string' && isNumeric(e) ? fmt(parseFloat(e) * f, dec) : e;
    const dimless = dimensionlessParams();
    let formulas = 0;
    for (const p of doc.params) {
      if (dimless.has(p.name)) continue;
      if (addsBareNumber(p.expr)) formulas++;
      p.expr = conv(p.expr);
    }
    for (const s of allShapes()) {
      for (const k in s.p) {
        if (!isLengthKey(k)) continue;
        if (addsBareNumber(s.p[k])) formulas++;
        s.p[k] = conv(s.p[k]);
      }
    }
    doc.units = u;
    doc.grid = u === 'in' ? 0.125 : 1;
    try { localStorage.setItem(UNITS_KEY, u); } catch (e) { /* sin almacenamiento */ }
    checkpoint(); fullRender();
    msg(`Medidas convertidas a ${u === 'in' ? 'pulgadas' : 'milímetros'}.` + (formulas ? ' Revisa las fórmulas que suman números sueltos.' : ''));
  }

  /* ================= Panel: Objetos ================= */
  /* ----- Capas: ocultar y bloquear figuras ----- */
  const ICON_EYE = '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const ICON_EYE_OFF = '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M3 3l18 18M10.6 6.1A9.7 9.7 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 4M6.5 6.9A17 17 0 0 0 2 12s4 7 10 7c1.6 0 3-.4 4.3-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  const ICON_LOCK = '<svg viewBox="0 0 24 24" width="14" height="14"><rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  const ICON_UNLOCK = '<svg viewBox="0 0 24 24" width="14" height="14"><rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/></svg>';
  function layerBtn(svg, title, active, onclick) {
    const b = h('button', { class: 'layer-btn' + (active ? ' on' : ''), title, 'aria-label': title, onclick: e => { e.stopPropagation(); onclick(); } });
    b.innerHTML = svg;
    return b;
  }
  function toggleLayer(s, key) {
    s[key] = !s[key];
    if (key === 'locked' && s.locked) nodeShow.delete(s.id);
    checkpoint(); fullRender();
  }
  function layerButtons() {
    const all = [...allShapes()];
    const anyHidden = all.some(s => s.hidden), anyLocked = all.some(s => s.locked);
    const box = $('#layerBtns');
    if (!box) return;
    box.replaceChildren();
    if (anyHidden) box.append(h('button', { class: 'small', onclick: () => { all.forEach(s => { s.hidden = false; }); checkpoint(); fullRender(); } }, 'Mostrar todo'));
    if (anyLocked) box.append(h('button', { class: 'small', onclick: () => { all.forEach(s => { s.locked = false; }); checkpoint(); fullRender(); } }, 'Desbloquear todo'));
  }

  function buildObjects() {
    const ul = $('#objects');
    ul.replaceChildren();
    layerButtons();
    if (!doc.shapes.length) {
      ul.append(h('li', { class: 'empty' }, 'Aún no hay objetos. Dibuja con las herramientas de la izquierda.'));
      return;
    }
    const add = (list, depth) => {
      for (const s of [...list].reverse()) {
        const type = s.type === 'group' ? `Grupo · ${MODES[s.p.mode || 'grupo']}` : TYPES[s.type].label;
        const isPlain = s.type === 'group' && (s.p.mode || 'grupo') === 'grupo';
        ul.append(h('li', {
          class: (sel.has(s.id) ? 'selected' : '') + (depth ? ' child' : '') + (s.hidden ? ' is-hidden' : '') + (s.locked ? ' is-locked' : ''),
          style: depth ? `padding-left:${8 + depth * 14}px` : null,
          onclick: e => {
            if (sh(e) || e.metaKey || e.ctrlKey) { sel.has(s.id) ? sel.delete(s.id) : sel.add(s.id); }
            else sel = new Set([s.id]);
            buildInspector(); buildObjects(); drawCanvas();
          },
        }, h('span', {}, isPlain ? h('span', { class: 'dot group' }) : h('span', { class: 'dot op-' + s.op }), s.name), h('span', { class: 'type' }, type),
          h('span', { class: 'layer-ctrls' }, layerBtn(s.hidden ? ICON_EYE_OFF : ICON_EYE, s.hidden ? 'Mostrar' : 'Ocultar', !!s.hidden, () => toggleLayer(s, 'hidden')), layerBtn(s.locked ? ICON_LOCK : ICON_UNLOCK, s.locked ? 'Desbloquear' : 'Bloquear (no se puede mover)', !!s.locked, () => toggleLayer(s, 'locked')))));
        if (s.children) add(s.children, depth + 1);
      }
    };
    add(doc.shapes, 0);
  }

  /* ================= Personalización local por lotes ================= */
  function selectedRoots() {
    return [...sel].map(byId).filter(s => s && !parentOf(s.id));
  }
  /* ----- Recorte: dividir figuras con una línea ----- */
  const clipEO = (type, subj, clp) => { const c = new CL.Clipper(); c.AddPaths(subj, CL.PolyType.ptSubject, true); c.AddPaths(clp, CL.PolyType.ptClip, true); const sol = new CL.Paths(); c.Execute(type, sol, CL.PolyFillType.pftEvenOdd, CL.PolyFillType.pftNonZero); return sol; };
  function divideWithLine() {
    evaluateParams(); evaluateAll();
    const roots = selectedRoots(), lines = roots.filter(s => s.type === 'line'), targets = roots.filter(s => s.type !== 'line');
    if (lines.length !== 1 || !targets.length) { msg('Dibuja una línea sobre la figura, selecciona la línea y la figura (Shift + clic) y pulsa «Dividir con la línea».'); return; }
    const L = lines[0], p1 = [len(L, 'x'), len(L, 'y')], p2 = [len(L, 'x2'), len(L, 'y2')], d = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    if (!(d > 0.01)) { msg('La línea es demasiado corta.'); return; }
    const u = [(p2[0] - p1[0]) / d, (p2[1] - p1[1]) / d], n = [-u[1], u[0]], B = 1e5;
    const half = sg => [[-B, 0], [B, 0], [B, B], [-B, B]].map(([a, b]) => ({ X: Math.round((p1[0] + u[0] * a + n[0] * b * sg) * SC), Y: Math.round((p1[1] + u[1] * a + n[1] * b * sg) * SC) }));
    const sides = [half(1), half(-1)];
    const made = [], skipped = [], notCrossed = [], replaced = [];
    for (const t of targets) {
      const r = evalCache.get(t.id);
      if (!r || SEPARABLE.has(t.type) || r.items.some(it => it.texts.length || (it.images || []).length || it.polys.some(p => !p.closed))) { skipped.push(t.name); continue; }
      const pieces = [];
      for (const sd of sides) for (const it of r.items) {
        const closed = it.polys.filter(p => p.closed && p.pts.length >= 3);
        if (!closed.length) continue;
        const part = fromC(clipEO(CL.ClipType.ctIntersection, toC(closed), [sd])).filter(p => Math.abs(polyArea(p.pts)) > 0.01);
        if (part.length) for (const grp of splitPieces(part)) pieces.push(grp.map(p => ({ ...p, op: it.op })));
      }
      const sideHits = sides.map(sd => r.items.some(it => fromC(clipEO(CL.ClipType.ctIntersection, toC(it.polys.filter(p => p.closed)), [sd])).length)).filter(Boolean).length;
      if (pieces.length < 2 || sideHits < 2) { notCrossed.push(t.name); continue; }
      const list = listOf(t.id), at = list.indexOf(t);
      const objs = pieces.map((pl, i) => { const o = importObject(`${t.name} · parte ${i + 1}`, pl, []); o.op = t.op; return o; });
      list.splice(at, 1, ...objs);
      made.push(...objs); replaced.push(t.name);
    }
    if (!made.length) { msg(skipped.length ? `No se puede dividir «${skipped[0]}» (tiene líneas abiertas, texto o es una caja: sepárala en piezas primero).` : 'La línea no cruza la figura: dibújala de lado a lado.'); return; }
    const li = listOf(L.id), lx = li.indexOf(L); if (lx >= 0) li.splice(lx, 1);
    sel = new Set(made.map(o => o.id));
    checkpoint(); fullRender();
    msg(`${replaced.length} figura(s) dividida(s) en ${made.length} piezas.` + (skipped.length ? ` No se pudo dividir: ${skipped.join(', ')}.` : '') + (notCrossed.length ? ` La línea no cruzaba: ${notCrossed.join(', ')}.` : ''));
  }

  let alignRef = 'seleccion';
  const ALIGN_REFS = { seleccion: 'La selección', hoja: 'La hoja de trabajo', primera: 'La primera figura elegida' };
  function alignmentSection(shapes) {
    if (shapes.some(s => parentOf(s.id))) return [h('p', { class: 'tip' }, 'Alinea los grupos completos desde el nivel principal.')];
    const gap = h('input', { type: 'number', min: '0', step: 'any', value: fmt(3 / unitMM, 3), 'aria-label': 'Separación' });
    const gapMM = () => Math.max(0, parseFloat(gap.value) * unitMM || 0);
    return [h('div', { class: 'insp-sub' }, 'Alinear selección'),
      propRow('Alinear respecto a', selectEl(ALIGN_REFS, alignRef, 'Alinear respecto a', v => { alignRef = v; })),
      h('div', { class: 'btn-grid' }, ...[
        ['left', 'Izquierda'], ['cx', 'Centro horizontal'], ['right', 'Derecha'],
        ['top', 'Arriba'], ['cy', 'Centro vertical'], ['bottom', 'Abajo'],
        ['dx', 'Distribuir horizontal'], ['dy', 'Distribuir vertical']
      ].map(([mode, label]) => h('button', { onclick: () => alignSelection(mode) }, label))),
      propRow(`Separación (${unitLabel()})`, gap),
      h('div', { class: 'btn-grid' },
        h('button', { title: 'Pone las figuras una al lado de otra, con esta separación exacta', onclick: () => stackSelection('x', gapMM()) }, 'En fila'),
        h('button', { title: 'Pone las figuras una debajo de otra, con esta separación exacta', onclick: () => stackSelection('y', gapMM()) }, 'En columna')),
      ...flipSection(),
      ...recortarSection(shapes)];
  }
  // Para una sola figura: colocarla en la hoja
  function sheetPositionSection() {
    return [h('div', { class: 'insp-sub' }, 'Posición en la hoja'),
      h('div', { class: 'btn-grid' }, ...[
        ['left', 'A la izquierda'], ['cx', 'Centrar ↔'], ['right', 'A la derecha'],
        ['top', 'Arriba'], ['cy', 'Centrar ↕'], ['bottom', 'Abajo']
      ].map(([mode, label]) => h('button', { onclick: () => alignSelection(mode, 'hoja') }, label))),
      h('button', { class: 'wide', onclick: () => { alignSelection('cx', 'hoja'); alignSelection('cy', 'hoja'); } }, 'Centrar en la hoja'),
      ...flipSection(),
      h('div', { class: 'btn-grid' }, h('button', { onclick: () => copySel(false), title: 'Cmd+C' }, 'Copiar'), h('button', { onclick: () => pasteClip(false), title: 'Cmd+V' }, 'Pegar'))];
  }
  // Recortar: dividir con una línea (se muestra si hay una línea y alguna figura elegidas)
  function recortarSection(shapes) {
    const hasLine = shapes.filter(s => s.type === 'line').length === 1 && shapes.some(s => s.type !== 'line');
    return [h('div', { class: 'insp-sub' }, 'Recortar'),
      h('button', { class: 'wide', title: 'Las figuras elegidas se quedan solo con la parte que cae dentro de la figura de más arriba', onclick: cropWithShape }, 'Recortar con la figura de encima'),
      h('button', { class: hasLine ? 'primary wide' : 'wide', title: 'Elige una línea dibujada sobre la figura y la figura: se divide en piezas independientes', onclick: divideWithLine }, 'Dividir con la línea'),
      hasLine ? null : h('p', { class: 'tip' }, 'Dibuja una línea que cruce la figura, elige la línea y la figura (Shift + clic) y pulsa el botón. Para quitar la parte que se cruza usa «Excluir», o «Restar» para recortar un agujero.')];
  }
  function alignSelection(mode, refOverride) {
    evaluateParams(); evaluateAll();
    const ref = refOverride || alignRef;
    const entries = selectedRoots().map(s => ({ s, b: bboxOfItems(worldCache.get(s.id) || []) })).filter(e => e.b);
    if (!entries.length || (entries.length < 2 && ref !== 'hoja')) return;
    let b = unionBox(entries.map(e => e.b));
    if (ref === 'hoja') b = { x: 0, y: 0, w: doc.sheet.w, h: doc.sheet.h };
    else if (ref === 'primera') { const first = [...sel].map(byId).find(s => s && entries.some(e => e.s === s)); const fe = entries.find(e => e.s === first); if (fe) b = fe.b; }
    if (mode === 'dx' || mode === 'dy') {
      if (entries.length < 3) { msg('Selecciona al menos tres objetos para distribuir.'); return; }
      b = unionBox(entries.map(e => e.b));
      const axis = mode === 'dx' ? 'x' : 'y', size = axis === 'x' ? 'w' : 'h';
      entries.sort((a, c) => a.b[axis] - c.b[axis]);
      const gap = (b[size] - entries.reduce((n, e) => n + e.b[size], 0)) / (entries.length - 1);
      let at = b[axis];
      for (const e of entries) { const d = at - e.b[axis]; moveShape(e.s, { ...e.s.p }, axis === 'x' ? d : 0, axis === 'y' ? d : 0); at += e.b[size] + gap; }
    } else {
      for (const e of entries) {
        const dx = mode === 'left' ? b.x - e.b.x : mode === 'right' ? b.x + b.w - e.b.x - e.b.w : mode === 'cx' ? b.x + b.w / 2 - e.b.x - e.b.w / 2 : 0;
        const dy = mode === 'top' ? b.y - e.b.y : mode === 'bottom' ? b.y + b.h - e.b.y - e.b.h : mode === 'cy' ? b.y + b.h / 2 - e.b.y - e.b.h / 2 : 0;
        moveShape(e.s, { ...e.s.p }, dx, dy);
      }
    }
    checkpoint(); fullRender();
  }
  // Fila o columna con separación exacta, empezando por la figura de más a la izquierda / más arriba
  function stackSelection(axis, gapMM) {
    evaluateParams(); evaluateAll();
    const entries = selectedRoots().map(s => ({ s, b: bboxOfItems(worldCache.get(s.id) || []) })).filter(e => e.b);
    if (entries.length < 2) { msg('Selecciona al menos dos objetos.'); return; }
    const size = axis === 'x' ? 'w' : 'h';
    entries.sort((a, c) => a.b[axis] - c.b[axis]);
    let at = entries[0].b[axis];
    for (const e of entries) { const d = at - e.b[axis]; moveShape(e.s, { ...e.s.p }, axis === 'x' ? d : 0, axis === 'y' ? d : 0); at += e.b[size] + gapMM; }
    checkpoint(); fullRender();
    msg(`${entries.length} figuras en ${axis === 'x' ? 'fila' : 'columna'}, ${fmt(gapMM / unitMM, 3)} ${unitLabel()} entre cada una.`);
  }
  const BATCH_MARKER = '{{nombre}}';
  function personalizeShapes(shapes, name, maxWidthMM) {
    let replacements = 0;
    function visit(s) {
      for (const key of ['texto', 'grabadoTexto', 'asaTexto']) {
        if (typeof s.p[key] === 'string' && s.p[key].includes(BATCH_MARKER)) {
          s.p[key] = s.p[key].split(BATCH_MARKER).join(name); replacements++;
          if (key === 'texto' && maxWidthMM > 0) {
            const size = len(s, 'tam', 10);
            const width = measureTextWidth(s.p[key], size, s.p.fuente);
            if (width > maxWidthMM) s.p.tam = String(size * maxWidthMM / width / unitMM);
          }
        }
      }
      (s.children || []).forEach(visit);
    }
    shapes.forEach(visit);
    return replacements;
  }
  function measureTextWidth(str, size, fontId) {
    const f = getFont(fontId);
    if (f) return f.getAdvanceWidth(str, size);
    const canvas = measureTextWidth.canvas || (measureTextWidth.canvas = document.createElement('canvas'));
    const ctx = canvas.getContext('2d');
    ctx.font = '100px ' + fontCss(fontId);
    return ctx.measureText(str).width * size / 100;
  }

  /* ================= Tipografías ================= */
  // Fuentes libres incluidas (licencia SIL Open Font License, en lib/fonts). Arial es la del sistema.
  const FONTS = [
    { id: 'arial', name: 'Arial (del sistema)' },
    { id: 'montserrat', name: 'Montserrat', file: 'Montserrat.ttf' },
    { id: 'bebas', name: 'Bebas Neue', file: 'BebasNeue.ttf' },
    { id: 'playfair', name: 'Playfair Display', file: 'PlayfairDisplay.ttf' },
    { id: 'cinzel', name: 'Cinzel', file: 'Cinzel.ttf' },
    { id: 'amatic', name: 'Amatic SC', file: 'AmaticSC.ttf' },
    { id: 'lobster', name: 'Lobster', file: 'Lobster.ttf' },
    { id: 'pacifico', name: 'Pacifico', file: 'Pacifico.ttf' },
    { id: 'dancing', name: 'Dancing Script', file: 'DancingScript.ttf' },
    { id: 'kaushan', name: 'Kaushan Script', file: 'KaushanScript.ttf' },
    { id: 'greatvibes', name: 'Great Vibes', file: 'GreatVibes.ttf' },
    { id: 'sacramento', name: 'Sacramento', file: 'Sacramento.ttf' },
    { id: 'allura', name: 'Allura', file: 'Allura.ttf' },
    { id: 'satisfy', name: 'Satisfy', file: 'Satisfy.ttf' },
    { id: 'courgette', name: 'Courgette', file: 'Courgette.ttf' },
    { id: 'yellowtail', name: 'Yellowtail', file: 'Yellowtail.ttf' },
    { id: 'parisienne', name: 'Parisienne', file: 'Parisienne.ttf' },
    { id: 'alexbrush', name: 'Alex Brush', file: 'AlexBrush.ttf' },
    { id: 'bangers', name: 'Bangers', file: 'Bangers.ttf' },
    { id: 'fredoka', name: 'Fredoka', file: 'Fredoka.ttf' },
    { id: 'luckiest', name: 'Luckiest Guy', file: 'LuckiestGuy.ttf' },
    { id: 'rubikmono', name: 'Rubik Mono One', file: 'RubikMonoOne.ttf' },
    { id: 'chewy', name: 'Chewy', file: 'Chewy.ttf' },
    { id: 'baloo', name: 'Baloo 2', file: 'Baloo2.ttf' },
    { id: 'caveatbrush', name: 'Caveat Brush', file: 'CaveatBrush.ttf' },
    { id: 'gochi', name: 'Gochi Hand', file: 'GochiHand.ttf' },
    { id: 'abril', name: 'Abril Fatface', file: 'AbrilFatface.ttf' },
    { id: 'baskerville', name: 'Libre Baskerville', file: 'LibreBaskerville.ttf' },
    { id: 'poppins', name: 'Poppins', file: 'Poppins.ttf' },
    { id: 'raleway', name: 'Raleway', file: 'Raleway.ttf' },
    { id: 'oswald', name: 'Oswald', file: 'Oswald.ttf' },
    { id: 'caveat', name: 'Caveat', file: 'Caveat.ttf' },
    { id: 'shadows', name: 'Shadows Into Light', file: 'ShadowsIntoLight.ttf' },
    { id: 'homemade', name: 'Homemade Apple', file: 'HomemadeApple.ttf' },
  ];
  const FONT_BY_ID = Object.fromEntries(FONTS.map(f => [f.id, f]));
  const fontCache = new Map(); // id → fuente lista | promesa de carga | 'error'
  const fontFamilyName = id => 'ELS-' + String(id).replace(/[^\w-]/g, '');
  function fontCss(id) {
    if (!id || id === 'arial' || (!FONT_BY_ID[id] && !(doc.assets && doc.assets[id]))) return 'Arial, Helvetica, sans-serif';
    return `'${fontFamilyName(id)}', Arial, sans-serif`;
  }
  // Carga la fuente (una sola vez). Devuelve una promesa; al terminar, redibuja.
  function loadFont(id) {
    if (!id || id === 'arial') return Promise.resolve(null);
    const cached = fontCache.get(id);
    if (cached && typeof cached.then === 'function') return cached;
    if (cached === 'error') return Promise.resolve(null);
    if (cached) return Promise.resolve(cached);
    const a = doc.assets && doc.assets[id];
    const src = FONT_BY_ID[id] ? fetch('lib/fonts/' + FONT_BY_ID[id].file).then(r => { if (!r.ok) throw new Error('no se encontró'); return r.arrayBuffer(); })
      : a && a.kind === 'font' ? Promise.resolve(Uint8Array.from(atob(a.data), c => c.charCodeAt(0)).buffer)
      : Promise.reject(new Error('fuente desconocida'));
    const pr = src.then(buf => {
      if (!window.opentype) throw new Error('falta lib/opentype.min.js');
      const font = opentype.parse(buf);
      fontCache.set(id, font);
      // También se registra en la página para las vistas previas del menú
      try { const ff = new FontFace(fontFamilyName(id), buf.slice(0)); ff.load().then(x => document.fonts.add(x)).catch(() => {}); } catch (e) { /* sin FontFace */ }
      scheduleRender();
      return font;
    }).catch(err => {
      fontCache.set(id, 'error');
      msg('No se pudo cargar la tipografía (' + err.message + '). Se usa Arial.');
      return null;
    });
    fontCache.set(id, pr);
    return pr;
  }
  function getFont(id) {
    if (!id || id === 'arial') return null;
    const c = fontCache.get(id);
    if (c && typeof c.then !== 'function' && c !== 'error') return c;
    if (!c) loadFont(id);
    return null;
  }
  let renderTimer = 0;
  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => { liveRender(); if (v3.open) build3D(); }, 30);
  }
  // Antes de exportar, espera a que estén cargadas todas las tipografías usadas
  function usedFonts() {
    const ids = new Set();
    for (const sh of allShapes()) for (const k of ['fuente', 'grabadoFuente', 'asaFuente']) if (sh.p[k] && sh.p[k] !== 'arial') ids.add(sh.p[k]);
    return [...ids];
  }
  function withFonts(fn) {
    const ids = usedFonts();
    if (!ids.length) return fn();
    msg('Preparando tipografías…');
    Promise.all(ids.map(loadFont)).then(() => fn());
  }

  // Convierte los textos con tipografía en contornos: se ven igual en cualquier programa y las letras
  // cursivas que se enciman quedan unidas (el láser no pasa dos veces).
  const outlineCache = new Map();
  function fontOutlines(it) {
    if (!it || !it.texts || !it.texts.some(t => t.font && t.font !== 'arial')) return it;
    const polys = it.polys.slice(), texts = [];
    for (const t of it.texts) {
      const f = getFont(t.font);
      if (!f || !t.str) { texts.push(t); continue; }
      const key = [t.font, t.str, t.size, t.x, t.y, t.rot, t.anchor].join('|');
      let out = outlineCache.get(key);
      if (!out) {
        const x0 = t.anchor === 'middle' ? t.x - f.getAdvanceWidth(t.str, t.size) / 2 : t.x;
        let pl = flattenPathD(f.getPath(t.str, x0, t.y, t.size).toPathData(3), Math.max(0.01, t.size / 500));
        if (t.rot) { const m = mR(t.rot, t.x, t.y); pl = pl.map(p => ({ closed: p.closed, pts: p.pts.map(q => apply(m, q)) })); }
        const closed = pl.filter(p => p.closed && p.pts.length >= 3);
        out = CL && closed.length ? fromC(normalize(toC(closed))) : closed;
        if (outlineCache.size > 800) outlineCache.clear();
        outlineCache.set(key, out);
      }
      polys.push(...out);
    }
    return { ...it, polys, texts };
  }

  // Sube una fuente propia (.ttf / .otf); queda guardada dentro del diseño
  function pickFont(onDone) {
    const input = h('input', { type: 'file', accept: '.ttf,.otf,font/ttf,font/otf' });
    input.addEventListener('change', () => {
      const file = input.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const buf = reader.result;
          if (!window.opentype) throw new Error('falta lib/opentype.min.js');
          const font = opentype.parse(buf);
          const bytes = new Uint8Array(buf);
          let bin = '';
          for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
          const id = 'f' + uid();
          const family = (font.names && font.names.fontFamily && (font.names.fontFamily.en || Object.values(font.names.fontFamily)[0])) || file.name.replace(/\.[^.]+$/, '');
          doc.assets = doc.assets || {};
          doc.assets[id] = { kind: 'font', name: family, file: file.name, data: btoa(bin) };
          fontCache.set(id, font);
          try { const ff = new FontFace(fontFamilyName(id), buf.slice(0)); ff.load().then(x => document.fonts.add(x)).catch(() => {}); } catch (e) { /* sin FontFace */ }
          onDone(id);
          msg(`Tipografía cargada: ${family}. Queda guardada dentro de este diseño.`);
        } catch (err) { msg('No se pudo leer esa fuente: ' + err.message); }
      };
      reader.readAsArrayBuffer(file);
    });
    input.click();
  }
  function buildBatch(base, names, columns, gap, maxWidth) {
    if (!names.length || names.length > 300) throw new Error('Escribe entre 1 y 300 nombres, uno por línea.');
    if (!Number.isInteger(columns) || columns < 1 || columns > 30 || !Number.isFinite(gap) || gap < 0 || !Number.isFinite(maxWidth) || maxWidth < 0) throw new Error('Revisa las columnas (1–30) y las medidas (0 o más).');
    const groups = names.map(name => {
      const children = base.map(cloneShape);
      if (!personalizeShapes(children, name, maxWidth)) throw new Error('Añade {{nombre}} a un texto editable del arte. Los nombres convertidos a curvas o en fotos no se pueden sustituir.');
      const validate = s => {
        if (!evalShape(s)) throw new Error('Una pieza tiene medidas inválidas. Corrígela antes de generar el lote.');
        (s.children || []).forEach(validate);
      };
      children.forEach(validate);
      const g = { id: uid(), type: 'group', name, op: 'corte', p: { mode: 'grupo', x: '0', y: '0', rot: '0' }, children };
      const result = evalShape(g);
      if (!result || !result.bbox || ![result.bbox.x, result.bbox.y, result.bbox.w, result.bbox.h].every(Number.isFinite)) throw new Error('El arte tiene medidas inválidas o está vacío.');
      return { g, b: result.bbox };
    });
    const cellW = Math.max(...groups.map(e => e.b.w)), cellH = Math.max(...groups.map(e => e.b.h));
    groups.forEach(({ g, b }, i) => { g.p.x = String(((i % columns) * (cellW + gap) - b.x) / unitMM); g.p.y = String((Math.floor(i / columns) * (cellH + gap) - b.y) / unitMM); });
    return groups.map(e => e.g);
  }
  /* ================= Acomodo automático de piezas (ahorra madera) ================= */
  // Cada pieza se trata como un rectángulo (su caja) y se acomoda con MaxRects, girándola 90° si así cabe mejor.
  // Si no caben en una hoja, se crean más hojas en fila hacia la derecha; cada hoja se exporta por separado.
  const NEST_GAP = 20; // mm entre hojas en el lienzo
  const SHEET_PRESETS = [
    ['Área de la máquina (la actual)', null],
    ['xTool P2S · listones (600 × 305 mm)', [600, 305]],
    ['xTool P2S · panal (556 × 280 mm)', [556, 280]],
    ['Madera 12 × 24 in (610 × 305 mm)', [609.6, 304.8]],
    ['Madera 12 × 18 in (457 × 305 mm)', [457.2, 304.8]],
    ['Madera 12 × 12 in (305 × 305 mm)', [304.8, 304.8]],
    ['Madera 24 × 24 in (610 × 610 mm)', [609.6, 609.6]],
    ['Acrílico 300 × 600 mm', [600, 300]],
  ];
  function maxRectsPack(items, W, H, allowRot) {
    const bins = [];
    const newBin = () => ({ free: [{ x: 0, y: 0, w: W, h: H }], placed: [] });
    const split = (bin, r) => {
      const out = [];
      for (const f of bin.free) {
        if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.h || r.y + r.h <= f.y) { out.push(f); continue; }
        if (r.x > f.x) out.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h });
        if (r.x + r.w < f.x + f.w) out.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - r.x - r.w, h: f.h });
        if (r.y > f.y) out.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y });
        if (r.y + r.h < f.y + f.h) out.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - r.y - r.h });
      }
      bin.free = out.filter((a, i) => !out.some((b, j) => i !== j && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h && (a.w < b.w || a.h < b.h || i > j)));
    };
    const tryBin = (bin, it) => {
      let best = null;
      for (const f of bin.free) {
        for (const rot of allowRot && it.canRot ? [false, true] : [false]) {
          const w = rot ? it.h : it.w, h = rot ? it.w : it.h;
          if (w > f.w + 1e-6 || h > f.h + 1e-6) continue;
          const s1 = Math.min(f.w - w, f.h - h), s2 = Math.max(f.w - w, f.h - h);
          if (!best || s1 < best.s1 - 1e-9 || (Math.abs(s1 - best.s1) < 1e-9 && s2 < best.s2)) best = { x: f.x, y: f.y, w, h, rot, s1, s2 };
        }
      }
      return best;
    };
    const failed = [];
    for (const it of items) {
      if (!(it.w <= W + 1e-6 && it.h <= H + 1e-6) && !(allowRot && it.canRot && it.h <= W + 1e-6 && it.w <= H + 1e-6)) { failed.push(it); continue; }
      let placed = null, bi = -1;
      for (let i = 0; i < bins.length && !placed; i++) { placed = tryBin(bins[i], it); bi = i; }
      if (!placed) { bins.push(newBin()); bi = bins.length - 1; placed = tryBin(bins[bi], it); }
      if (!placed) { failed.push(it); continue; }
      bins[bi].placed.push({ it, x: placed.x, y: placed.y, w: placed.w, h: placed.h, rot: placed.rot });
      split(bins[bi], { x: placed.x, y: placed.y, w: placed.w, h: placed.h });
    }
    return { bins, failed };
  }
  // Área real de madera de una pieza (contornos menos agujeros), en mm²
  function pieceArea(items) {
    const polys = items.flatMap(it => it.polys.filter(p => p.closed && p.pts.length > 2));
    let a = 0;
    for (const p of polys) {
      const depth = polys.filter(q => q !== p && inPoly(p.pts[0], q.pts)).length;
      a += (depth % 2 === 0 ? 1 : -1) * Math.abs(polyArea(p.pts));
    }
    return Math.max(0, a);
  }

  function runNest(o) {
    evaluateParams(); evaluateAll();
    let roots = selectedRoots();
    if (!roots.length) roots = doc.shapes.filter(s => !s.hidden);
    roots = roots.filter(s => !s.hidden && !s.locked);
    const boxes = roots.filter(s => SEPARABLE.has(s.type));
    if (boxes.length) {
      if (!confirm(`Para acomodar mejor, ${boxes.length > 1 ? 'las cajas se separan' : '«' + boxes[0].name + '» se separa'} en piezas independientes (dejan de cambiar con los parámetros). Deshacer las vuelve a juntar. ¿Continuar?`)) return false;
      const keep = roots.filter(s => !SEPARABLE.has(s.type));
      separateMany(boxes);
      roots = [...keep, ...[...sel].map(byId).filter(x => x && !parentOf(x.id))];
      evaluateParams(); evaluateAll();
    }
    const units = [];
    for (const s of roots) {
      const r = evalCache.get(s.id);
      if (!r || !r.bbox) continue;
      const canRot = o.rotate && s.type !== 'text' && s.type !== 'line' && 'rot' in s.p && (!s.p.rep || s.p.rep === 'no');
      units.push({ s, w: r.bbox.w, h: r.bbox.h, area: pieceArea(r.items), canRot });
    }
    if (!units.length) { msg('No hay piezas para acomodar.'); return false; }
    const W = o.w - 2 * o.margin + o.gap, H = o.h - 2 * o.margin + o.gap;
    const items = units.map(u => ({ ...u, w: u.w + o.gap, h: u.h + o.gap })).sort((a, b) => b.w * b.h - a.w * a.h || Math.max(b.w, b.h) - Math.max(a.w, a.h));
    const { bins, failed } = maxRectsPack(items, W, H, o.rotate);
    checkpoint();
    // 1) gira las piezas que lo pidieron; 2) vuelve a medir; 3) mueve cada una a su lugar
    const jobs = [];
    bins.forEach((bin, k) => { for (const p of bin.placed) jobs.push({ u: p.it, k, x: p.x, y: p.y, rot: p.rot }); });
    for (const j of jobs) if (j.rot) { const cur = j.u.s.p.rot; j.u.s.p.rot = shiftExpr(cur === undefined || cur === '' ? '0' : String(cur), 90); }
    evaluateParams(); evaluateAll();
    for (const j of jobs) {
      const r = evalCache.get(j.u.s.id);
      if (!r || !r.bbox) continue;
      const tx = j.k * (o.w + NEST_GAP) + o.margin + j.x, ty = o.margin + j.y;
      moveShape(j.u.s, { ...j.u.s.p }, tx - r.bbox.x, ty - r.bbox.y);
    }
    const used = bins.map(bin => bin.placed.reduce((a, p) => a + p.it.area, 0));
    doc.sheet = { w: o.w, h: o.h };
    doc.nest = { count: Math.max(1, bins.length), w: o.w, h: o.h, gap: NEST_GAP, used, pieces: bins.map(b => b.placed.length), failed: failed.map(f => f.s.name) };
    sel = new Set(jobs.map(j => j.u.s.id));
    checkpoint(); fullRender(); fitView();
    const pct = used.reduce((a, b) => a + b, 0) / (doc.nest.count * o.w * o.h) * 100;
    msg(`${jobs.length} pieza(s) en ${doc.nest.count} hoja(s) · madera usada ${fmt(pct, 0)} %` + (failed.length ? ` · ${failed.length} no cabe(n) en la hoja` : ''));
    return true;
  }

  function openNest() {
    evaluateParams(); evaluateAll();
    if (!doc.shapes.length) { msg('Primero crea o abre un diseño con piezas para acomodar.'); return; }
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-labelledby': 'nestTitle' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const cur = doc.nest && doc.nest.w ? doc.nest : doc.sheet;
    const presetSel = h('select', { 'aria-label': 'Tamaño de la hoja de madera' }, ...SHEET_PRESETS.map(([l], i) => h('option', { value: String(i) }, l)));
    const wIn = h('input', { type: 'number', min: '1', step: 'any', value: fmt(cur.w / unitMM, 3) });
    const hIn = h('input', { type: 'number', min: '1', step: 'any', value: fmt(cur.h / unitMM, 3) });
    const gapIn = h('input', { type: 'number', min: '0', step: 'any', value: fmt(3 / unitMM * (isInch() ? 1 : 1), 3) });
    const marIn = h('input', { type: 'number', min: '0', step: 'any', value: fmt(5 / unitMM, 3) });
    const rot = h('input', { type: 'checkbox', checked: '' });
    presetSel.onchange = () => {
      const p = SHEET_PRESETS[+presetSel.value][1] || [doc.sheet.w, doc.sheet.h];
      wIn.value = fmt(p[0] / unitMM, 3); hIn.value = fmt(p[1] / unitMM, 3);
    };
    const roots = selectedRoots();
    const status = h('p', { class: 'tip', role: 'status' }, roots.length ? `Se acomodan las ${roots.length} figura(s) seleccionada(s).` : `Se acomodan todas las figuras del diseño (${doc.shapes.length}).`);
    const go = h('button', { class: 'primary' }, 'Acomodar');
    go.onclick = () => {
      const o = { w: parseFloat(wIn.value) * unitMM, h: parseFloat(hIn.value) * unitMM, gap: parseFloat(gapIn.value) * unitMM, margin: parseFloat(marIn.value) * unitMM, rotate: rot.checked };
      if (![o.w, o.h, o.gap, o.margin].every(Number.isFinite) || o.w < 10 || o.h < 10 || o.gap < 0 || o.margin < 0) { status.textContent = 'Revisa los números: la hoja debe medir al menos 10 mm y la separación no puede ser negativa.'; return; }
      close();
      runNest(o);
    };
    const cancel = h('button', { onclick: close }, 'Cancelar');
    const row = (l, el) => h('label', {}, l, el);
    dialog.append(h('h2', { id: 'nestTitle' }, 'Acomodar piezas (ahorrar madera)'),
      h('p', {}, 'Coloca las piezas lo más juntas posible dentro de la hoja de madera; si no caben en una, usa más hojas.'),
      row('Hoja de madera', presetSel),
      h('div', { class: 'nest-grid' }, row(`Ancho (${unitLabel()})`, wIn), row(`Alto (${unitLabel()})`, hIn), row(`Separación entre piezas (${unitLabel()})`, gapIn), row(`Margen del borde (${unitLabel()})`, marIn)),
      h('label', { class: 'check' }, rot, ' Permitir girar las piezas 90° (ahorra más madera)'),
      status,
      h('div', { class: 'dialog-actions' }, cancel, go));
    document.body.append(dialog);
    dialog.showModal();
  }
  /* ----- ¿Cuántos caben? Cuenta copias del diseño por hoja, sin mover nada ----- */
  const FIT_SHEETS = [['Madera 12 × 12 in', 304.8, 304.8], ['Madera 12 × 18 in', 457.2, 304.8], ['Madera 12 × 24 in', 609.6, 304.8], ['Madera 24 × 24 in', 609.6, 609.6], ['Plancha 600 × 300 mm', 600, 300], ['Plancha 900 × 600 mm', 900, 600], ['Plancha 1200 × 600 mm', 1200, 600], ['Plancha 1220 × 610 mm (4 × 2 ft)', 1220, 610], ['Plancha 2440 × 1220 mm (8 × 4 ft)', 2440, 1220]];
  function fitUnits() {
    evaluateParams(); evaluateAll();
    let roots = selectedRoots();
    if (!roots.length) roots = doc.shapes;
    roots = roots.filter(s => !s.hidden && !s.locked);
    const cut = [];
    for (const s of roots) {
      const r = evalCache.get(s.id);
      if (!r) continue;
      for (const it of r.items) if (it.op !== 'grabado') for (const pl of it.polys) if (pl.closed && pl.pts.length > 2) cut.push(pl);
    }
    const groups = (cut.length ? splitPieces(cut) : []).map(g => ({ g, b: bboxOfItems([{ polys: g, texts: [] }]) }));
    // lo que queda dentro de otra pieza (letras grabadas, contornos de guía) no es una pieza aparte
    const inner = (a, o) => a !== o && a.b.x >= o.b.x - 1e-6 && a.b.y >= o.b.y - 1e-6 && a.b.x + a.b.w <= o.b.x + o.b.w + 1e-6 && a.b.y + a.b.h <= o.b.y + o.b.h + 1e-6;
    return groups.filter(a => !groups.some(o => inner(a, o))).map(({ g, b }) => ({ w: b.w, h: b.h, area: pieceArea([{ polys: g }]) }));
  }
  // Cuántas copias completas del diseño caben en una hoja
  function fitCopies(units, sw, sh, gap, margin, rot) {
    const W = sw - 2 * margin + gap, H = sh - 2 * margin + gap;
    if (W <= 0 || H <= 0) return 0;
    const bound = Math.max(1, Math.floor(W * H / units.reduce((a, u) => a + (u.w + gap) * (u.h + gap), 0)) + 1);
    let k = 0;
    while (k < Math.min(bound, 300)) {
      const items = [];
      for (let c = 0; c <= k; c++) for (const u of units) items.push({ w: u.w + gap, h: u.h + gap, canRot: rot });
      items.sort((a, b) => b.w * b.h - a.w * a.h);
      const { bins, failed } = maxRectsPack(items, W, H, rot);
      if (failed.length || bins.length !== 1) break;
      k++;
    }
    return k;
  }
  // Cuántas piezas de una lista caben en UNA plancha (repitiendo la lista hasta llenarla)
  function fitPieces(units, sw, sh, gap, margin, rot) {
    const W = sw - 2 * margin + gap, H = sh - 2 * margin + gap;
    if (W <= 0 || H <= 0 || !units.length) return 0;
    const need = Math.min(400, Math.ceil(W * H / units.reduce((a, u) => a + (u.w + gap) * (u.h + gap), 0)) + 1);
    const items = [];
    for (let c = 0; c < need; c++) for (const u of units) items.push({ w: u.w + gap, h: u.h + gap, canRot: rot });
    items.sort((a, b) => b.w * b.h - a.w * a.h);
    const { bins } = maxRectsPack(items, W, H, rot);
    return bins.length ? bins[0].placed.length : 0;
  }
  // Acomodo de UNA plancha llena: posiciones de cada pieza (en mm, dentro de la plancha)
  function fitLayout(units, sw, sh, gap, margin, rot) {
    const W = sw - 2 * margin + gap, H = sh - 2 * margin + gap;
    if (W <= 0 || H <= 0 || !units.length) return [];
    const need = Math.min(400, Math.ceil(W * H / units.reduce((a, u) => a + (u.w + gap) * (u.h + gap), 0)) + 1);
    const items = [];
    for (let c = 0; c < need; c++) for (const u of units) items.push({ w: u.w + gap, h: u.h + gap, canRot: rot, label: u.label || 'Pieza' });
    items.sort((a, b) => b.w * b.h - a.w * a.h);
    const { bins } = maxRectsPack(items, W, H, rot);
    return bins.length ? bins[0].placed.map(p => ({ x: margin + p.x, y: margin + p.y, w: p.w - gap, h: p.h - gap, label: p.it.label })) : [];
  }
  function fitSheets(units, n, sw, sh, gap, margin, rot) {
    const W = sw - 2 * margin + gap, H = sh - 2 * margin + gap, items = [];
    for (let c = 0; c < n; c++) for (const u of units) items.push({ w: u.w + gap, h: u.h + gap, canRot: rot });
    items.sort((a, b) => b.w * b.h - a.w * a.h);
    const { bins, failed } = maxRectsPack(items, W, H, rot);
    return failed.length ? null : bins.length;
  }
  const FIT_THICK = [['1/16″ (1.5 mm)', 1.5], ['1/8″ (3 mm)', 3], ['3/16″ (4.8 mm)', 4.8], ['1/4″ (6 mm)', 6.35], ['3/8″ (9.5 mm)', 9.5], ['1/2″ (12.7 mm)', 12.7]];
  function openFit() {
    const designUnits = fitUnits();
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-labelledby': 'fitTitle' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    evaluateParams();
    const pv = el => { try { const v = evalExpr(String(el.value).replace(',', '.'), vars); return typeof v === 'number' ? v : NaN; } catch (e) { return NaN; } };
    const num = (v, o = {}) => h('input', { type: o.step === '1' ? 'number' : 'text', inputmode: 'decimal', value: String(v), ...(o.step === '1' ? { min: o.min || '1', step: '1' } : {}) });
    const dec = mm => fmt(mm / unitMM, 3);
    const mode = h('select', { 'aria-label': 'De dónde salen las piezas' },
      h('option', { value: 'manual' }, 'Escribir las medidas de las piezas'),
      ...(designUnits.length ? [h('option', { value: 'design' }, `${selectedRoots().length ? 'Usar lo que tengo seleccionado' : 'Usar todo mi diseño'} (${designUnits.length} pieza${designUnits.length > 1 ? 's' : ''})`)] : []));
    if (designUnits.length) mode.value = 'design';
    const pw = num(fmt(127 / unitMM, 3)), ph = num(fmt(127 / unitMM, 3)), pn = num('5', { step: '1', min: '1' });
    const cov = h('input', { type: 'checkbox' }), cw = num(fmt(127 / unitMM, 3)), ch = num(fmt(127 / unitMM, 3)), cn = num('1', { step: '1', min: '1' });
    const sheetSel = h('select', { 'aria-label': 'Tamaño de la plancha' },
      ...FIT_SHEETS.map(([l], i) => h('option', { value: String(i) }, l)),
      h('option', { value: 'mach' }, 'Área de la máquina (la actual)'), h('option', { value: 'custom' }, 'Otra medida…'));
    sheetSel.value = '2';
    const sw = num(dec(609.6)), sh = num(dec(304.8));
    const thickSel = h('select', { 'aria-label': 'Grosor de la madera' }, ...FIT_THICK.map(([l, v]) => h('option', { value: String(v) }, l)), h('option', { value: 'custom' }, 'Otro grosor…'));
    thickSel.value = '6.35';
    const tIn = num(dec(6.35));
    const gapIn = num(dec(3)), marIn = num(dec(5)), qtyIn = num('10', { step: '1', min: '1' });
    const PRICE_KEY = 'evergreen-love-studio:precio-plancha';
    let savedPrice = {}; try { savedPrice = JSON.parse(localStorage.getItem(PRICE_KEY) || '{}') || {}; } catch (e) { savedPrice = {}; }
    const priceIn = num(savedPrice.precio || '');
    priceIn.placeholder = 'opcional, ej. 8.00';
    const priceAlt = num(savedPrice.alterno || ''); priceAlt.placeholder = 'opcional: otro proveedor o grosor';
    const minIn = num(savedPrice.minutos || ''); minIn.placeholder = 'minutos de láser por caja';
    const hourIn = num(savedPrice.hora || ''); hourIn.placeholder = 'costo del láser por hora';
    const profitIn = num(savedPrice.ganancia || ''); profitIn.placeholder = 'ej. 40';
    const curSel = h('select', { 'aria-label': 'Moneda' }, ...['$', '€', '£', 'MXN $', 'COP $', 'USD $'].map(c => h('option', { value: c }, c)));
    curSel.value = savedPrice.moneda || '$';
    const rot = h('input', { type: 'checkbox', checked: '' });
    const plist = doc.params.filter(p => Number.isFinite(vars[p.name]));
    const tParam = plist.find(p => /^(grosor|espesor|thickness|t)$/i.test(p.name));
    if (tParam) {
      const mm = vars[tParam.name] * unitMM, near = FIT_THICK.find(t => Math.abs(t[1] - mm) < 0.3);
      if (near) thickSel.value = String(near[1]); else { thickSel.value = 'custom'; tIn.value = tParam.name; }
    }
    const out = h('div', { class: 'fit-out' });
    const manualBox = h('div', {});
    const areaTxt = mm2 => isInch() ? `${fmt(mm2 / 645.16, 0)} in² (${fmt(mm2 / 645.16 / 144, 2)} ft²)` : `${fmt(mm2 / 100, 0)} cm² (${fmt(mm2 / 1e6, 2)} m²)`;
    const L = mm => fmt(mm / unitMM, 2) + ' ' + unitLabel();
    const row = (l, el) => h('label', {}, l, el);
    const syncVis = () => {
      manualBox.hidden = mode.value !== 'manual';
      sw.parentElement.hidden = sh.parentElement.hidden = sheetSel.value !== 'custom';
      tIn.parentElement.hidden = thickSel.value !== 'custom';
      cw.parentElement.hidden = ch.parentElement.hidden = cn.parentElement.hidden = !cov.checked;
    };
    const getUnits = () => {
      if (mode.value === 'design') return designUnits;
      const w = pv(pw) * unitMM, hh = pv(ph) * unitMM, n = Math.floor(+pn.value);
      if (!(w > 0 && hh > 0 && n >= 1)) return null;
      const u = [];
      for (let i = 0; i < n; i++) u.push({ w, h: hh, area: w * hh, label: 'Pieza' });
      if (cov.checked) {
        const w2 = pv(cw) * unitMM, h2 = pv(ch) * unitMM, n2 = Math.floor(+cn.value);
        if (!(w2 > 0 && h2 > 0 && n2 >= 1)) return null;
        for (let i = 0; i < n2; i++) u.push({ w: w2, h: h2, area: w2 * h2, label: 'Cobertura' });
      }
      return u;
    };
    const calc = () => {
      syncVis();
      const gap = pv(gapIn) * unitMM, mar = pv(marIn) * unitMM, qty = Math.floor(+qtyIn.value);
      const units = getUnits();
      if (!units) { out.replaceChildren(h('p', { class: 'tip err-tip' }, 'Revisa las medidas y las cantidades de las piezas: deben ser números (o nombres de Parámetros) mayores que cero.')); return; }
      if (![gap, mar].every(Number.isFinite) || gap < 0 || mar < 0 || !(qty >= 1)) { out.replaceChildren(h('p', { class: 'tip err-tip' }, 'Revisa la separación, el margen y la cantidad de cajas.')); return; }
      const thick = thickSel.value === 'custom' ? pv(tIn) * unitMM : pv(thickSel);
      const thickName = thickSel.value === 'custom' ? L(thick) : FIT_THICK.find(t => String(t[1]) === thickSel.value)[0];
      const tot = units.reduce((a, u) => a + u.area, 0);
      const mach = ['Área de la máquina (la actual)', doc.sheet.w, doc.sheet.h];
      const chosen = sheetSel.value === 'custom' ? [`Mi plancha ${L(pv(sw) * unitMM)} × ${L(pv(sh) * unitMM)}`, pv(sw) * unitMM, pv(sh) * unitMM]
        : sheetSel.value === 'mach' ? mach : FIT_SHEETS[+sheetSel.value];
      if (!(chosen[1] > 0 && chosen[2] > 0)) { out.replaceChildren(h('p', { class: 'tip err-tip' }, 'Revisa el tamaño de la plancha.')); return; }
      const compute = ([name, w, hh]) => {
        const fits = units.every(u => (u.w <= w - 2 * mar && u.h <= hh - 2 * mar) || (rot.checked && u.h <= w - 2 * mar && u.w <= hh - 2 * mar));
        if (!fits) return { name, err: 'Alguna pieza es más grande que la plancha' };
        const k = fitCopies(units, w, hh, gap, mar, rot.checked), n = fitSheets(units, qty, w, hh, gap, mar, rot.checked);
        if (n === null) return { name, err: 'No se pudo acomodar' };
        return { name, k, n, p: fitPieces(units, w, hh, gap, mar, rot.checked), bought: n * w * hh, used: qty * tot };
      };
      const typeCounts = ([, w, hh]) => {
        const one = (ww, h2, name) => `${fitPieces([{ w: ww, h: h2 }], w, hh, gap, mar, rot.checked)} ${name} de ${fmt(ww / unitMM, 2)} × ${fmt(h2 / unitMM, 2)} ${unitLabel()}`;
        const parts = [one(pv(pw) * unitMM, pv(ph) * unitMM, 'piezas')];
        if (cov.checked) parts.push(one(pv(cw) * unitMM, pv(ch) * unitMM, 'coberturas'));
        return 'si cortas solo un tipo: ' + parts.join(' o ');
      };
      const mine = compute(chosen);
      const others = [...FIT_SHEETS, mach].filter(s => s[0] !== chosen[0]).map(compute);
      // Costo: precio de la plancha elegida; para las otras se estima por área (mismo precio por m²)
      const price = parseFloat(String(priceIn.value).replace(',', '.'));
      const hasPrice = Number.isFinite(price) && price > 0;
      const cur = curSel.value.replace(/\s*\$$/, '').trim() || '$';
      const money = v => (cur === '$' || cur === '' ? '$' : cur + ' ') + (cur === '$' || cur === '' ? '' : '') + fmt(v, 2);
      const moneyTxt = v => (cur === '€' || cur === '£' ? cur : '$') + fmt(v, 2) + (['MXN', 'COP', 'USD'].includes(cur) ? ' ' + cur : '');
      const perArea = hasPrice ? price / (chosen[1] * chosen[2]) : 0;
      try { localStorage.setItem(PRICE_KEY, JSON.stringify({ precio: priceIn.value, moneda: curSel.value, alterno: priceAlt.value, minutos: minIn.value, hora: hourIn.value, ganancia: profitIn.value })); } catch (e) { /* sin almacenamiento */ }
      const num0 = el => { const v = parseFloat(String(el.value).replace(',', '.')); return Number.isFinite(v) && v > 0 ? v : 0; };
      const laserMin = num0(minIn), laserHour = num0(hourIn), profit = num0(profitIn), priceB = num0(priceAlt);
      const woodPerBox = hasPrice && mine && !mine.err ? mine.n * price / qty : 0;
      const laserPerBox = laserMin && laserHour ? laserMin * laserHour / 60 : 0;
      const costPerBox = woodPerBox + laserPerBox;
      const costLines = [];
      if (hasPrice && !mine.err) {
        costLines.push(`Madera: ${moneyTxt(woodPerBox)} por caja.`);
        if (laserPerBox) costLines.push(`Láser: ${moneyTxt(laserPerBox)} por caja (${fmt(laserMin, 1)} min a ${moneyTxt(laserHour)} por hora).`);
        if (laserPerBox) costLines.push(`Costo total por caja: ${moneyTxt(costPerBox)}; ${qty} cajas: ${moneyTxt(costPerBox * qty)}.`);
        if (profit) costLines.push(`Con ${fmt(profit, 0)} % de ganancia, precio de venta sugerido: ${moneyTxt(costPerBox * (1 + profit / 100))} por caja (ganas ${moneyTxt(costPerBox * profit / 100)} por caja, ${moneyTxt(costPerBox * profit / 100 * qty)} en ${qty}).`);
        if (priceB) {
          const woodB = mine.n * priceB / qty, diff = woodB - woodPerBox;
          costLines.push(`Comparando con la plancha a ${moneyTxt(priceB)}: ${moneyTxt(woodB)} de madera por caja (${diff <= 0 ? 'ahorras ' + moneyTxt(-diff) : 'pagas ' + moneyTxt(diff) + ' más'} por caja, ${moneyTxt(Math.abs(diff) * qty)} en ${qty}).`);
        }
      }
      const piecesPerBox = units.length;
      let listTxt = '';
      if (mode.value === 'design') {
        const g = {};
        for (const u of units) { const k = `${fmt(Math.max(u.w, u.h) / unitMM, 2)} × ${fmt(Math.min(u.w, u.h) / unitMM, 2)}`; g[k] = (g[k] || 0) + 1; }
        listTxt = `Piezas de tu diseño (con los Parámetros de ahora): ${Object.entries(g).map(([k, v]) => `${v} de ${k} ${unitLabel()}`).join(', ')}. `;
      }
      const head = mine.err
        ? h('p', { class: 'tip err-tip' }, `${mine.name}: ${mine.err}.`)
        : h('div', { class: 'fit-main' },
          h('div', { class: 'fit-big' }, `${mine.n} plancha${mine.n > 1 ? 's' : ''}`),
          h('p', { class: 'tip' }, listTxt + `Para ${qty} caja${qty > 1 ? 's' : ''} (${piecesPerBox} pieza${piecesPerBox > 1 ? 's' : ''} cada una, ${qty * piecesPerBox} en total) en madera de ${thickName}. Plancha: ${mine.name.replace('Madera ', '')}. `
            + `Compras ${areaTxt(mine.bought)} y se corta ${areaTxt(mine.used)}; aprovechas el ${fmt(mine.used / mine.bought * 100, 0)} % y sobra el ${fmt((1 - mine.used / mine.bought) * 100, 0)} %. `
            + (hasPrice ? `Costo de la madera: ${moneyTxt(mine.n * price)} en total, ${moneyTxt(mine.n * price / qty)} por caja. ` : '')
            + `En cada plancha caben ${mine.p} pieza${mine.p > 1 ? 's' : ''}`
            + (mode.value === 'manual' ? ` (${typeCounts(chosen)})` : '') + '. '
            + (mine.k ? `Eso son ${mine.k} caja${mine.k > 1 ? 's' : ''} completa${mine.k > 1 ? 's' : ''} por plancha.` : 'Una caja no cabe completa en una plancha, así que sus piezas se reparten.')));
      const costBox = costLines.length ? h('div', { class: 'fit-main' }, h('div', { class: 'insp-sub' }, 'Costos'), ...costLines.map(t => h('p', { class: 'tip' }, t))) : null;
      const tr = r => r.err ? h('tr', {}, h('td', {}, r.name), h('td', { colspan: hasPrice ? '7' : '6' }, r.err))
        : h('tr', {}, h('td', {}, r.name), h('td', { class: 'n' }, String(r.p)), h('td', {}, r.k ? String(r.k) : 'no cabe completa'), h('td', { class: 'n' }, `${r.n} plancha${r.n > 1 ? 's' : ''}`),
          h('td', {}, areaTxt(r.bought)), h('td', {}, areaTxt(r.used)), h('td', {}, fmt((1 - r.used / r.bought) * 100, 0) + ' %'),
          ...(hasPrice ? [h('td', {}, moneyTxt(r.bought * perArea))] : []));
      const preview = h('div', {});
      const layout = mine.err ? [] : fitLayout(units, chosen[1], chosen[2], gap, mar, rot.checked);
      if (layout.length) {
        const f = v => fmt(v, 2);
        const cnt = {};
        const rects = layout.map(p => { cnt[p.label] = (cnt[p.label] || 0) + 1; return `<rect x="${f(p.x)}" y="${f(p.y)}" width="${f(p.w)}" height="${f(p.h)}" fill="${p.label === 'Cobertura' ? '#d9b88f' : '#c9d9c4'}" stroke="#2f6b4a" stroke-width="${f(Math.max(chosen[1], chosen[2]) / 400)}"/>`; }).join('');
        preview.innerHTML = `<svg viewBox="-3 -3 ${f(chosen[1] + 6)} ${f(chosen[2] + 6)}" style="width:100%;max-height:260px;background:#fff;border:1px solid var(--border);border-radius:8px" role="img" aria-label="Plancha con las piezas acomodadas"><rect x="0" y="0" width="${f(chosen[1])}" height="${f(chosen[2])}" fill="#faf7ef" stroke="#8a7a5a" stroke-dasharray="${f(chosen[1] / 80)}"/>${rects}</svg>`;
        const place = h('button', { class: 'wide' }, `Poner estas ${layout.length} piezas en el lienzo`);
        place.onclick = () => {
          if (doc.shapes.length && !confirm(`Se agregan ${layout.length} piezas al diseño actual, sobre una plancha de ${L(chosen[1])} × ${L(chosen[2])}. ¿Continuar?`)) return;
          checkpoint();
          const cn = {};
          const made = layout.map(p => {
            cn[p.label] = (cn[p.label] || 0) + 1;
            return node('rect', `${p.label} ${cn[p.label]}`, 'corte', { x: fmt(p.x / unitMM, 3), y: fmt(p.y / unitMM, 3), w: fmt(p.w / unitMM, 3), h: fmt(p.h / unitMM, 3), r: '0', rot: '0' });
          });
          doc.shapes.push(...made);
          doc.sheet = { w: chosen[1], h: chosen[2] };
          sel = new Set(made.map(s => s.id));
          checkpoint(); fullRender(); fitView();
          close();
          msg(`${made.length} piezas puestas en el lienzo, en una plancha de ${L(chosen[1])} × ${L(chosen[2])}.`);
        };
        preview.append(h('p', { class: 'tip' }, `Así quedan en una plancha: ${Object.entries(cnt).map(([k, v]) => `${v} ${k.toLowerCase()}${v > 1 ? 's' : ''}`).join(' y ')}.`));
        if (mode.value === 'manual') preview.append(place);
      }
      out.replaceChildren(head, ...(costBox ? [costBox] : []), preview, h('p', { class: 'insp-sub' }, 'Comparación con otros tamaños'),
        h('div', { class: 'fit-table' }, h('table', {}, h('tr', {}, h('th', {}, 'Plancha'), h('th', {}, 'Piezas por plancha'), h('th', {}, 'Cajas por plancha'), h('th', {}, `Necesitas (${qty})`), h('th', {}, 'Madera a comprar'), h('th', {}, 'Madera usada'), h('th', {}, 'Sobrante'), ...(hasPrice ? [h('th', {}, 'Costo (aprox. por área)')] : [])), tr(mine), ...others.map(tr))));
    };
    [mode, pw, ph, pn, cov, cw, ch, cn, sheetSel, sw, sh, thickSel, tIn, gapIn, marIn, qtyIn, priceIn, curSel, priceAlt, minIn, hourIn, profitIn, rot].forEach(el => { el.addEventListener('input', calc); el.addEventListener('change', calc); });
    manualBox.append(
      h('div', { class: 'nest-grid' }, row(`Ancho de la pieza (${unitLabel()})`, pw), row(`Alto de la pieza (${unitLabel()})`, ph), row('Piezas por caja', pn)),
      h('label', { class: 'check' }, cov, ' La caja lleva cobertura (tapa)'),
      h('div', { class: 'nest-grid' }, row(`Ancho de la cobertura (${unitLabel()})`, cw), row(`Alto de la cobertura (${unitLabel()})`, ch), row('Coberturas por caja', cn)));
    dialog.append(h('h2', { id: 'fitTitle' }, '¿Cuánta madera necesito?'),
      h('p', {}, 'Dime las piezas, cuántas cajas quieres, la plancha y el grosor, y calculo cuántas planchas necesitas. No mueve nada de tu diseño.'),
      row('Piezas', mode),
      plist.length ? h('p', { class: 'tip' }, 'Medidas de Parámetros que puedes usar en los cuadros (escribe el nombre o una cuenta, como ancho o alto*2): ' + plist.map(p => `${p.name} = ${fmt(vars[p.name], 3)} ${unitLabel()}`).join(' · ')) : null,
      manualBox,
      h('div', { class: 'nest-grid' }, row('¿Cuántas cajas quieres hacer?', qtyIn), row('Grosor de la madera', thickSel), row('Tamaño de la plancha', sheetSel), row(`Grosor (${unitLabel()})`, tIn),
        row(`Ancho de la plancha (${unitLabel()})`, sw), row(`Alto de la plancha (${unitLabel()})`, sh), row(`Separación entre piezas (${unitLabel()})`, gapIn), row(`Margen del borde (${unitLabel()})`, marIn), row('Precio de una plancha', priceIn), row('Moneda', curSel), row('Precio alternativo (comparar)', priceAlt), row('Minutos de láser por caja', minIn), row('Costo del láser por hora', hourIn), row('Ganancia %', profitIn)),
      h('label', { class: 'check' }, rot, ' Permitir girar las piezas 90°'),
      out,
      h('div', { class: 'dialog-actions' }, h('button', { class: 'primary', onclick: close }, 'Cerrar')));
    document.body.append(dialog);
    dialog.showModal();
    calc();
  }
  // Una hoja del acomodo: las piezas cuyo centro cae dentro de ella
  function sheetItems(k) {
    const { items } = exportItems(), n = doc.nest, x0 = k * (n.w + n.gap);
    return { x0, items: items.filter(it => { const b = bboxOfItems([it]); return b && b.x + b.w / 2 >= x0 - 1 && b.x + b.w / 2 <= x0 + n.w + 1; }) };
  }
  function exportSheets(kind) {
    if (!doc.nest || !doc.nest.count) return;
    let k = 0;
    const next = () => {
      if (k >= doc.nest.count) return;
      const idx = k; withFonts(() => (kind === 'dxf' ? exportDXF : exportSVG)({ sheet: idx }));
      k++; setTimeout(next, 900);
    };
    next();
    msg(`Exportando ${doc.nest.count} archivo(s), uno por hoja. Si tu navegador pregunta, permite las descargas múltiples.`);
  }

  /* ================= Imágenes: quitar el fondo y vectorizar (trace) ================= */
  const loadImage = href => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('imagen no válida')); i.src = href; });
  function workCanvas(img, maxSide) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;   // sirve para imágenes y para canvas
    const k = Math.min(1, maxSide / Math.max(iw, ih)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(iw * k)); c.height = Math.max(1, Math.round(ih * k));
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, c.width, c.height);
    return { c, x, w: c.width, h: c.height };
  }
  // Luminosidad 0-255 (lo transparente cuenta como blanco)
  function grayOf(data, w, h) {
    const g = new Float32Array(w * h);
    for (let i = 0, p = 0; i < g.length; i++, p += 4) {
      const a = data[p + 3] / 255;
      g[i] = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) * a + 255 * (1 - a);
    }
    return g;
  }
  function otsuLevel(g) {
    const hist = new Array(256).fill(0);
    for (const v of g) hist[Math.max(0, Math.min(255, Math.round(v)))]++;
    const total = g.length;
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, lvl = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sB += t * hist[t];
      const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; lvl = t; }
    }
    return lvl;
  }
  function boxBlurField(src, w, h, r) {
    if (r <= 0) return src;
    const tmp = new Float32Array(src.length), out = new Float32Array(src.length), n = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += src[y * w + Math.max(0, Math.min(w - 1, x))];
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = acc / n;
        acc += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.max(0, Math.min(h - 1, y)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = acc / n;
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    return out;
  }
  // Curvas de nivel (marching squares): devuelve lazos cerrados [[x, y], …] donde el valor cruza "level"; lo que está por debajo queda dentro
  function contoursAt(f, w, h, level) {
    const val = (x, y) => (x < 0 || y < 0 || x >= w || y >= h) ? 255 : f[y * w + x];
    const stride = w + 2, eid = (horiz, x, y) => ((y + 1) * stride + (x + 1)) * 2 + (horiz ? 0 : 1);
    const edges = new Map(), segs = [];
    const lerp = (a, b) => { const d = b - a; return d === 0 ? 0.5 : (level - a) / d; };
    const getEdge = (id, pt) => { let e = edges.get(id); if (!e) { e = { pt, s: [] }; edges.set(id, e); } return e; };
    const TABLE = [[], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], [[3, 0], [1, 2]], [[0, 2]], [[3, 2]], [[3, 2]], [[0, 2]], [[0, 1], [3, 2]], [[1, 2]], [[3, 1]], [[0, 1]], [[3, 0]], []];
    for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
      const tl = val(x, y), tr = val(x + 1, y), br = val(x + 1, y + 1), bl = val(x, y + 1);
      const idx = (tl < level ? 1 : 0) | (tr < level ? 2 : 0) | (br < level ? 4 : 0) | (bl < level ? 8 : 0);
      if (idx === 0 || idx === 15) continue;
      const pts = [
        () => getEdge(eid(true, x, y), [x + lerp(tl, tr), y]),       // 0: arriba
        () => getEdge(eid(false, x + 1, y), [x + 1, y + lerp(tr, br)]), // 1: derecha
        () => getEdge(eid(true, x, y + 1), [x + lerp(bl, br), y + 1]),  // 2: abajo
        () => getEdge(eid(false, x, y), [x, y + lerp(tl, bl)]),         // 3: izquierda
      ];
      for (const [a, b] of TABLE[idx]) { const ea = pts[a](), eb = pts[b](); const sg = { a: ea, b: eb, used: false }; ea.s.push(sg); eb.s.push(sg); segs.push(sg); }
    }
    const loops = [];
    for (const sg0 of segs) {
      if (sg0.used) continue;
      sg0.used = true;
      const path = [sg0.a.pt]; let cur = sg0.b, start = sg0.a, guard = 0;
      while (cur !== start && guard++ < 5e6) {
        path.push(cur.pt);
        const nx = cur.s.find(q => !q.used);
        if (!nx) break;
        nx.used = true;
        cur = nx.a === cur ? nx.b : nx.a;
      }
      if (path.length >= 3) loops.push(path);
    }
    return loops;
  }
  const loopArea = pts => { let a = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]); return a / 2; };
  function simplifyLoop(pts, tol) {
    if (tol <= 0 || pts.length < 6) return pts;
    const sd = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy; if (!L) return Math.hypot(p[0] - a[0], p[1] - a[1]); const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)); return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)); };
    const dp = (arr) => {
      const keep = new Array(arr.length).fill(false); keep[0] = keep[arr.length - 1] = true;
      const stack = [[0, arr.length - 1]];
      while (stack.length) {
        const [i, j] = stack.pop(); let md = 0, mi = -1;
        for (let k = i + 1; k < j; k++) { const d = sd(arr[k], arr[i], arr[j]); if (d > md) { md = d; mi = k; } }
        if (md > tol && mi > 0) { keep[mi] = true; stack.push([i, mi], [mi, j]); }
      }
      return arr.filter((_, k) => keep[k]);
    };
    // lazo cerrado: se parte por el punto más lejano del primero
    let far = 0, fd = 0; for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } }
    const a = dp(pts.slice(0, far + 1)), b = dp([...pts.slice(far), pts[0]]);
    return [...a.slice(0, -1), ...b.slice(0, -1)];
  }
  function traceImageData(id, w, h, o) {
    let g = grayOf(id.data, w, h);
    if (o.invert) g = g.map(v => 255 - v);
    g = boxBlurField(g, w, h, o.blur);
    const loops = contoursAt(g, w, h, o.level);
    const out = [];
    for (const lp of loops) {
      if (Math.abs(loopArea(lp)) < o.minArea) continue;
      const s = simplifyLoop(lp, o.tol);
      if (s.length >= 3) out.push(s);
    }
    return out;
  }

  // Ventana común (vista previa a la izquierda, controles a la derecha)
  function imageDialog(title, help) {
    const dialog = h('dialog', { class: 'batch-dialog imgtool-dialog', 'aria-label': title });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    return { dialog, close, head: [h('h2', {}, title), h('p', { class: 'tip' }, help)] };
  }
  const sliderRow = (label, min, max, step, value, onInput, fmtv = v => v) => {
    const out = h('span', { class: 'slider-val' }, String(fmtv(value))), inp = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
    inp.addEventListener('input', () => { out.textContent = String(fmtv(+inp.value)); onInput(+inp.value); });
    return { el: h('label', { class: 'slider-row' }, h('span', {}, label, ' ', out), inp), inp, out };
  };

  async function openTraceTool(s) {
    const a = doc.assets[s.p.asset];
    if (!a || a.kind !== 'image') return;
    let img;
    try { img = await loadImage(a.href); } catch (e) { msg('No se pudo leer la imagen.'); return; }
    const W = workCanvas(img, 700), id = W.x.getImageData(0, 0, W.w, W.h);
    const { dialog, close, head } = imageDialog('Vectorizar imagen (trace)', 'Convierte la imagen en contornos que se pueden cortar o grabar. Funciona mejor con logos, dibujos y siluetas con buen contraste.');
    const st = { level: otsuLevel(grayOf(id.data, W.w, W.h)), blur: 1, tol: 0.6, minArea: 30, invert: false, mode: 'corte', keep: false };
    const view = h('canvas', { class: 'imgtool-canvas' });
    view.width = W.w; view.height = W.h;
    const status = h('p', { class: 'tip', role: 'status' });
    let loops = [], timer = 0;
    const draw = () => {
      const c = view.getContext('2d');
      c.clearRect(0, 0, W.w, W.h); c.globalAlpha = 0.35; c.drawImage(W.c, 0, 0); c.globalAlpha = 1;
      c.lineWidth = Math.max(1, W.w / 400); c.strokeStyle = '#e0301e'; c.fillStyle = st.mode === 'grabado' ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0)';
      c.beginPath();
      for (const lp of loops) { lp.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); }
      if (st.mode === 'grabado') c.fill('evenodd'); c.stroke();
    };
    const run = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        loops = traceImageData(id, W.w, W.h, st);
        draw();
        const pts = loops.reduce((n, l) => n + l.length, 0);
        status.textContent = loops.length ? `${loops.length} contorno(s), ${pts} puntos.` + (pts > 20000 ? ' Son muchos puntos: sube «Suavidad».' : '') : 'No se encontró ninguna forma: mueve el umbral o cambia «La forma es lo oscuro / lo claro».';
        go.disabled = !loops.length;
      }, 90);
    };
    const levelRow = sliderRow('Umbral (qué es forma)', 1, 254, 1, Math.round(st.level), v => { st.level = v; run(); });
    const blurRow = sliderRow('Suavizar la imagen', 0, 5, 1, st.blur, v => { st.blur = v; run(); });
    const tolRow = sliderRow('Suavidad del contorno (menos puntos)', 0, 5, 0.1, st.tol, v => { st.tol = v; run(); }, v => v.toFixed(1));
    const areaRow = sliderRow('Ignorar manchas menores a (px²)', 0, 500, 5, st.minArea, v => { st.minArea = v; run(); });
    const auto = h('button', { onclick: () => { st.level = otsuLevel(grayOf(id.data, W.w, W.h)); levelRow.inp.value = st.level; levelRow.out.textContent = Math.round(st.level); run(); } }, 'Umbral automático');
    const inv = h('select', { 'aria-label': 'Qué parte es la forma' }, h('option', { value: 'no' }, 'La forma es lo oscuro'), h('option', { value: 'si' }, 'La forma es lo claro'));
    inv.onchange = () => { st.invert = inv.value === 'si'; run(); };
    const modeSel = h('select', { 'aria-label': 'Resultado' }, h('option', { value: 'corte' }, 'Contorno para cortar (rojo)'), h('option', { value: 'grabado' }, 'Relleno para grabar (negro)'));
    modeSel.onchange = () => { st.mode = modeSel.value; draw(); };
    const keep = h('input', { type: 'checkbox' }); keep.onchange = () => { st.keep = keep.checked; };
    const go = h('button', { class: 'primary', disabled: '' }, 'Crear vectores');
    go.onclick = () => {
      if (!loops.length) return;
      const x = len(s, 'x'), y = len(s, 'y'), wmm = Math.abs(len(s, 'w')), hmm = s.p.prop === 'no' ? Math.abs(len(s, 'h')) : wmm * a.h / a.w;
      const rot = num(s, 'rot', 0) || 0, cx = x + wmm / 2, cy = y + hmm / 2, cs = Math.cos(rot * DEG), sn = Math.sin(rot * DEG);
      const place = ([px, py]) => { const X = x + px * wmm / W.w, Y = y + py * hmm / W.h; return rot ? [cx + (X - cx) * cs - (Y - cy) * sn, cy + (X - cx) * sn + (Y - cy) * cs] : [X, Y]; };
      const polys = loops.map(lp => ({ closed: true, op: st.mode, pts: lp.map(place) }));
      const o = importObject(nextName((s.name || 'Imagen') + ' vectorizada'), polys, []);
      o.op = st.mode;
      const list = listOf(s.id), i = list.indexOf(s);
      list.splice(st.keep ? i + 1 : i, st.keep ? 0 : 1, o);
      sel = new Set([o.id]);
      close(); checkpoint(); fullRender();
      msg(`Vectorizada: ${loops.length} contorno(s). Edita sus puntos con doble clic y conviértelos en curvas con la Pluma.`);
    };
    const side = h('div', { class: 'imgtool-side' },
      h('label', {}, 'Qué parte es la forma', inv), levelRow.el, auto, blurRow.el, tolRow.el, areaRow.el,
      h('label', {}, 'Resultado', modeSel), h('label', { class: 'check' }, keep, ' Conservar la imagen original'), status);
    dialog.append(...head, h('div', { class: 'imgtool' }, h('div', { class: 'imgtool-view' }, view), side),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
    run();
  }

  async function openBgTool(s) {
    const a = doc.assets[s.p.asset];
    if (!a || a.kind !== 'image') return;
    let img;
    try { img = await loadImage(a.href); } catch (e) { msg('No se pudo leer la imagen.'); return; }
    const W = workCanvas(img, 900), src = W.x.getImageData(0, 0, W.w, W.h), n = W.w * W.h;
    const { dialog, close, head } = imageDialog('Quitar el fondo', 'Haz clic en el fondo para elegir su color; ajusta la tolerancia. Con el pincel borras o recuperas a mano.');
    const st = { target: [src.data[0], src.data[1], src.data[2]], tol: 40, contiguous: true, feather: 1, tool: 'pick', size: 18 };
    const manual = new Int16Array(n).fill(-1);
    let alpha = new Uint8Array(n).fill(255), timer = 0;
    const view = h('canvas', { class: 'imgtool-canvas checker' });
    view.width = W.w; view.height = W.h;
    const status = h('p', { class: 'tip', role: 'status' });
    const dist = i => { const p = i * 4; return Math.sqrt(((src.data[p] - st.target[0]) ** 2 + (src.data[p + 1] - st.target[1]) ** 2 + (src.data[p + 2] - st.target[2]) ** 2) / 3); };
    const compute = () => {
      const bg = new Uint8Array(n), isBg = i => src.data[i * 4 + 3] < 12 || dist(i) <= st.tol;
      if (st.contiguous) {
        const stack = [];
        const push = i => { if (!bg[i] && isBg(i)) { bg[i] = 1; stack.push(i); } };
        for (let x = 0; x < W.w; x++) { push(x); push((W.h - 1) * W.w + x); }
        for (let y = 0; y < W.h; y++) { push(y * W.w); push(y * W.w + W.w - 1); }
        if (st.seed !== undefined) push(st.seed);
        while (stack.length) {
          const i = stack.pop(), x = i % W.w, y = (i - x) / W.w;
          if (x > 0) push(i - 1); if (x < W.w - 1) push(i + 1); if (y > 0) push(i - W.w); if (y < W.h - 1) push(i + W.w);
        }
      } else for (let i = 0; i < n; i++) if (isBg(i)) bg[i] = 1;
      let f = Float32Array.from(bg, v => v ? 0 : 255);
      f = boxBlurField(f, W.w, W.h, st.feather);
      alpha = Uint8Array.from(f, v => Math.max(0, Math.min(255, Math.round(v))));
    };
    const render = () => {
      const out = W.x.createImageData(W.w, W.h);
      let kept = 0;
      for (let i = 0; i < n; i++) {
        const a2 = manual[i] >= 0 ? manual[i] : alpha[i], p = i * 4;
        out.data[p] = src.data[p]; out.data[p + 1] = src.data[p + 1]; out.data[p + 2] = src.data[p + 2]; out.data[p + 3] = Math.round(src.data[p + 3] * a2 / 255);
        if (a2 > 127) kept++;
      }
      view.getContext('2d').putImageData(out, 0, 0);
      status.textContent = `Se conserva el ${Math.round(kept / n * 100)} % de la imagen.`;
      return out;
    };
    const recompute = () => { clearTimeout(timer); timer = setTimeout(() => { compute(); render(); }, 70); };
    compute(); render();
    const posOf = e => { const r = view.getBoundingClientRect(); return [Math.floor((e.clientX - r.left) * W.w / r.width), Math.floor((e.clientY - r.top) * W.h / r.height)]; };
    const paint = (x, y, restore) => {
      const r = st.size * W.w / view.getBoundingClientRect().width / 2;
      for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(W.h - 1, Math.ceil(y + r)); yy++) for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(W.w - 1, Math.ceil(x + r)); xx++) if ((xx - x) ** 2 + (yy - y) ** 2 <= r * r) manual[yy * W.w + xx] = restore ? 255 : 0;
    };
    let painting = false;
    view.addEventListener('pointerdown', e => {
      const [x, y] = posOf(e);
      if (x < 0 || y < 0 || x >= W.w || y >= W.h) return;
      if (st.tool === 'pick') { const p = (y * W.w + x) * 4; st.target = [src.data[p], src.data[p + 1], src.data[p + 2]]; st.seed = y * W.w + x; swatch.style.background = `rgb(${st.target.join(',')})`; manual.fill(-1); compute(); render(); return; }
      painting = true; view.setPointerCapture(e.pointerId); paint(x, y, st.tool === 'restore'); render();
    });
    view.addEventListener('pointermove', e => { if (!painting) return; const [x, y] = posOf(e); paint(x, y, st.tool === 'restore'); render(); });
    view.addEventListener('pointerup', () => { painting = false; });
    const swatch = h('span', { class: 'swatch' }); swatch.style.background = `rgb(${st.target.join(',')})`;
    const tolRow = sliderRow('Tolerancia del color', 0, 150, 1, st.tol, v => { st.tol = v; recompute(); });
    const featRow = sliderRow('Suavizar el borde', 0, 4, 1, st.feather, v => { st.feather = v; recompute(); });
    const sizeRow = sliderRow('Tamaño del pincel', 4, 80, 2, st.size, v => { st.size = v; });
    const toolSel = h('select', { 'aria-label': 'Herramienta' }, h('option', { value: 'pick' }, 'Elegir el color del fondo (clic)'), h('option', { value: 'erase' }, 'Pincel: borrar'), h('option', { value: 'restore' }, 'Pincel: recuperar'));
    toolSel.onchange = () => { st.tool = toolSel.value; view.style.cursor = st.tool === 'pick' ? 'crosshair' : 'cell'; };
    const cont = h('input', { type: 'checkbox', checked: '' }); cont.onchange = () => { st.contiguous = cont.checked; recompute(); };
    const reset = h('button', { onclick: () => { manual.fill(-1); render(); } }, 'Deshacer el pincel');
    const go = h('button', { class: 'primary' }, 'Quitar fondo');
    go.onclick = () => {
      const out = render(), c = document.createElement('canvas');
      c.width = W.w; c.height = W.h; c.getContext('2d').putImageData(out, 0, 0);
      const nid = 'a' + uid();
      doc.assets[nid] = { ...a, w: W.w, h: W.h, href: c.toDataURL('image/png') };
      s.p.asset = nid;
      close(); checkpoint(); fullRender();
      msg('Fondo quitado. Ahora puedes vectorizar la imagen para cortarla o dejarla para grabar.');
    };
    const side = h('div', { class: 'imgtool-side' }, h('label', {}, 'Herramienta', toolSel), h('div', { class: 'swatch-row' }, 'Color del fondo ', swatch),
      tolRow.el, h('label', { class: 'check' }, cont, ' Solo el fondo que toca el borde'), featRow.el, sizeRow.el, reset, status);
    dialog.append(...head, h('div', { class: 'imgtool' }, h('div', { class: 'imgtool-view' }, view), side),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
  }

  /* ================= Recortar (crop) ================= */
  // Aplica un recorte (en píxeles de trabajo) a la imagen de una figura, dejando lo que queda en su mismo lugar
  function applyImageCrop(s, a, W, r) {
    const x = len(s, 'x'), y = len(s, 'y'), wmm = Math.abs(len(s, 'w')), hmm = s.p.prop === 'no' ? Math.abs(len(s, 'h')) : wmm * a.h / a.w;
    const kx = wmm / W.w, ky = hmm / W.h;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(r.w)); c.height = Math.max(1, Math.round(r.h));
    c.getContext('2d').drawImage(W.c, Math.round(r.x), Math.round(r.y), c.width, c.height, 0, 0, c.width, c.height);
    const nid = 'a' + uid();
    doc.assets[nid] = { ...a, w: c.width, h: c.height, href: c.toDataURL('image/png'), realW: a.realW ? a.realW * c.width / W.w : a.realW };
    s.p.asset = nid;
    s.p.x = fmt((x + Math.round(r.x) * kx) / unitMM); s.p.y = fmt((y + Math.round(r.y) * ky) / unitMM);
    s.p.w = fmt(c.width * kx / unitMM, 3);
    if (s.p.prop === 'no') s.p.h = fmt(c.height * ky / unitMM, 3);
  }
  async function openCropTool(s) {
    const a = doc.assets[s.p.asset];
    if (!a || a.kind !== 'image') return;
    if ((num(s, 'rot', 0) || 0) !== 0) { msg('Pon la rotación de la imagen en 0° para recortarla.'); return; }
    let img;
    try { img = await loadImage(a.href); } catch (e) { msg('No se pudo leer la imagen.'); return; }
    const W = workCanvas(img, 1600);
    const { dialog, close, head } = imageDialog('Recortar imagen', 'Arrastra el recuadro o sus bordes y esquinas para elegir lo que se queda. Arrastra fuera del recuadro para dibujar uno nuevo.');
    let r = { x: W.w * 0.1, y: W.h * 0.1, w: W.w * 0.8, h: W.h * 0.8 }, ratio = 0, act = null;
    const view = h('canvas', { class: 'imgtool-canvas' });
    view.width = W.w; view.height = W.h;
    const info = h('p', { class: 'tip', role: 'status' });
    const clamp = () => {
      r.w = Math.max(8, Math.min(W.w, r.w)); r.h = Math.max(8, Math.min(W.h, r.h));
      r.x = Math.max(0, Math.min(W.w - r.w, r.x)); r.y = Math.max(0, Math.min(W.h - r.h, r.y));
    };
    const draw = () => {
      const c = view.getContext('2d');
      c.clearRect(0, 0, W.w, W.h); c.drawImage(W.c, 0, 0);
      c.fillStyle = 'rgba(0,0,0,0.5)'; c.beginPath(); c.rect(0, 0, W.w, W.h); c.rect(r.x, r.y, r.w, r.h); c.fill('evenodd');
      const f = W.w / 700 + 0.5;
      c.strokeStyle = '#fff'; c.lineWidth = 2 * f; c.strokeRect(r.x, r.y, r.w, r.h);
      c.fillStyle = '#fff'; c.strokeStyle = '#2f7d4f'; c.lineWidth = 1.5 * f;
      for (const [hx, hy] of handles()) { c.beginPath(); c.rect(hx - 5 * f, hy - 5 * f, 10 * f, 10 * f); c.fill(); c.stroke(); }
      const k = a.realW ? a.realW / W.w : 0;
      info.textContent = `Recorte: ${Math.round(r.w)} × ${Math.round(r.h)} px (${fmt(r.w / W.w * 100, 0)} % del ancho).`;
    };
    const handles = () => [[r.x, r.y], [r.x + r.w / 2, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h / 2], [r.x + r.w, r.y + r.h], [r.x + r.w / 2, r.y + r.h], [r.x, r.y + r.h], [r.x, r.y + r.h / 2]];
    const NAMES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    const pos = e => { const b = view.getBoundingClientRect(); return [(e.clientX - b.left) * W.w / b.width, (e.clientY - b.top) * W.h / b.height, W.w / b.width]; };
    view.addEventListener('pointerdown', e => {
      const [px, py, f] = pos(e);
      const hs = handles(), hi = hs.findIndex(([x, y]) => Math.abs(x - px) < 12 * f && Math.abs(y - py) < 12 * f);
      view.setPointerCapture(e.pointerId);
      if (hi >= 0) act = { kind: NAMES[hi], r0: { ...r } };
      else if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) act = { kind: 'move', r0: { ...r }, sx: px, sy: py };
      else act = { kind: 'new', sx: px, sy: py };
    });
    view.addEventListener('pointermove', e => {
      if (!act) return;
      const [px, py] = pos(e), o = act.r0;
      if (act.kind === 'move') { r.x = o.x + px - act.sx; r.y = o.y + py - act.sy; clamp(); }
      else if (act.kind === 'new') { r = { x: Math.min(act.sx, px), y: Math.min(act.sy, py), w: Math.abs(px - act.sx), h: Math.abs(py - act.sy) }; if (ratio) r.h = r.w / ratio; clamp(); }
      else {
        let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
        const k = act.kind;
        if (k.includes('w')) x0 = Math.min(px, x1 - 8); if (k.includes('e')) x1 = Math.max(px, x0 + 8);
        if (k.includes('n')) y0 = Math.min(py, y1 - 8); if (k.includes('s')) y1 = Math.max(py, y0 + 8);
        x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W.w, x1); y1 = Math.min(W.h, y1);
        r = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        if (ratio) {
          if (k === 'n' || k === 's') { const nw = r.h * ratio; r.x += (r.w - nw) / 2; r.w = nw; }
          else { const nh = r.w / ratio; if (k.includes('n')) r.y = y1 - nh; r.h = nh; }
        }
        clamp();
      }
      draw();
    });
    const end = () => { act = null; };
    view.addEventListener('pointerup', end); view.addEventListener('pointercancel', end);
    const ratioSel = h('select', { 'aria-label': 'Proporción' }, ...[['Libre', 0], ['Cuadrado 1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['16:9', 16 / 9], ['Como la imagen', W.w / W.h]].map(([l, v]) => h('option', { value: String(v) }, l)));
    ratioSel.onchange = () => { ratio = +ratioSel.value; if (ratio) { r.h = r.w / ratio; clamp(); if (r.h > W.h) { r.h = W.h; r.w = r.h * ratio; clamp(); } } draw(); };
    const all = h('button', { onclick: () => { r = { x: 0, y: 0, w: W.w, h: W.h }; draw(); } }, 'Toda la imagen');
    const go = h('button', { class: 'primary' }, 'Recortar');
    go.onclick = () => { applyImageCrop(s, a, W, r); close(); checkpoint(); fullRender(); msg('Imagen recortada; sigue en su mismo lugar. Puedes quitarle el fondo o vectorizarla.'); };
    dialog.append(...head, h('div', { class: 'imgtool' }, h('div', { class: 'imgtool-view' }, view), h('div', { class: 'imgtool-side' }, h('label', {}, 'Proporción', ratioSel), all, info)),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
    draw();
  }
  // Recortar con la figura de encima: las demás figuras se quedan solo con la parte que cae dentro de ella (las imágenes, dentro de su caja)
  async function cropWithShape() {
    evaluateParams(); evaluateAll();
    const order = selectedRoots().sort((p, q) => doc.shapes.indexOf(p) - doc.shapes.indexOf(q));
    if (order.length < 2) { msg('Dibuja un rectángulo (o cualquier figura cerrada) encima de lo que quieres recortar, elige todo con Shift + clic y pulsa «Recortar con la figura de encima».'); return; }
    const cutter = order[order.length - 1], targets = order.slice(0, -1), cr = evalCache.get(cutter.id);
    const closed = cr ? cr.items.flatMap(it => it.polys.filter(p => p.closed && p.pts.length >= 3)) : [];
    if (!closed.length) { msg('La figura de encima debe ser cerrada (rectángulo, círculo, polígono…).'); return; }
    const clipPaths = normalize(toC(closed)), cb = cr.bbox;
    const made = [], skipped = [], empty = [];
    for (const t of targets) {
      const r = evalCache.get(t.id), a = t.type === 'import' && doc.assets && doc.assets[t.p.asset];
      if (!r || SEPARABLE.has(t.type)) { skipped.push(t.name); continue; }
      if (a && a.kind === 'image') {
        if ((num(t, 'rot', 0) || 0) !== 0) { skipped.push(t.name); continue; }
        let img; try { img = await loadImage(a.href); } catch (e) { skipped.push(t.name); continue; }
        const Wc = workCanvas(img, 1600), x = len(t, 'x'), y = len(t, 'y'), wmm = Math.abs(len(t, 'w')), hmm = t.p.prop === 'no' ? Math.abs(len(t, 'h')) : wmm * a.h / a.w;
        const x0 = Math.max(x, cb.x), y0 = Math.max(y, cb.y), x1 = Math.min(x + wmm, cb.x + cb.w), y1 = Math.min(y + hmm, cb.y + cb.h);
        if (x1 - x0 < 0.2 || y1 - y0 < 0.2) { empty.push(t.name); continue; }
        applyImageCrop(t, a, Wc, { x: (x0 - x) / wmm * Wc.w, y: (y0 - y) / hmm * Wc.h, w: (x1 - x0) / wmm * Wc.w, h: (y1 - y0) / hmm * Wc.h });
        made.push(t);
        continue;
      }
      if (r.items.some(it => (it.images || []).length)) { skipped.push(t.name); continue; }
      const pieces = [];
      for (const it of r.items) {
        const cl = it.polys.filter(p => p.closed && p.pts.length >= 3);
        if (!cl.length) continue;
        const part = fromC(clipEO(CL.ClipType.ctIntersection, toC(cl), clipPaths)).filter(p => Math.abs(polyArea(p.pts)) > 0.01);
        if (part.length) for (const grp of splitPieces(part)) pieces.push(grp.map(p => ({ ...p, op: it.op })));
      }
      if (!pieces.length) { empty.push(t.name); continue; }
      const list = listOf(t.id), at = list.indexOf(t);
      const objs = pieces.map((pl, i) => { const o = importObject(pieces.length > 1 ? `${t.name} · parte ${i + 1}` : t.name, pl, []); o.op = t.op; return o; });
      list.splice(at, 1, ...objs);
      made.push(...objs);
    }
    if (!made.length) { msg(empty.length ? 'Ninguna figura toca la de encima: colócala sobre lo que quieres conservar.' : `No se pudo recortar: ${skipped.join(', ')}.`); return; }
    const li = listOf(cutter.id), lx = li.indexOf(cutter); if (lx >= 0) li.splice(lx, 1);
    sel = new Set(made.map(o => o.id));
    checkpoint(); fullRender();
    msg(`Recortado: ${made.length} figura(s).` + (empty.length ? ` Quedaron fuera: ${empty.join(', ')}.` : '') + (skipped.length ? ` No se pudo recortar: ${skipped.join(', ')}.` : ''));
  }

  /* ================= Soldar letras (unir las letras en un solo contorno) ================= */
  function roundGrow(paths, d) {
    const co = new CL.ClipperOffset(2, 0.01 * SC);
    co.AddPaths(paths, CL.JoinType.jtRound, CL.EndType.etClosedPolygon);
    const sol = new CL.Paths();
    co.Execute(sol, d * SC);
    return sol;
  }
  async function openWeldTool(s) {
    if (!s || s.type !== 'text') return;
    const fid = s.p.fuente || 'arial';
    if (fid === 'arial') {
      // Arial del sistema no se puede convertir en curvas: se pasa a Montserrat (la forma de las letras casi no cambia)
      s.p.fuente = 'montserrat'; fullRender();
      msg('«Arial del sistema» no se puede soldar: cambié la tipografía a Montserrat para poder unir las letras.');
      return openWeldTool(s);
    }
    try { await loadFont(fid); } catch (e) { msg('No se pudo cargar la tipografía.'); return; }
    evaluateParams(); evaluateAll();
    const r = evalCache.get(s.id);
    if (!r) return;
    const base = r.items.flatMap(it => fontOutlines(it).polys).filter(p => p.closed && p.pts.length >= 3);
    if (!base.length) { msg('No hay letras que convertir: escribe el texto primero.'); return; }
    const dialog = h('dialog', { class: 'batch-dialog imgtool-dialog', 'aria-label': 'Soldar letras' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const st = { grow: 0, fill: false, op: 'corte', keep: false };
    const bb = ptsBoxAll(base), pad = 4, W = 760, sc = W / (bb.x1 - bb.x0 + 2 * pad), CW = Math.round((bb.x1 - bb.x0 + 2 * pad) * sc), CH = Math.max(60, Math.round((bb.y1 - bb.y0 + 2 * pad) * sc));
    const cv = h('canvas', { class: 'imgtool-canvas', width: String(CW), height: String(CH) });
    const status = h('p', { class: 'tip', role: 'status' });
    let polys = [];
    const compute = () => {
      let u = normalize(toC(base));
      if (st.grow > 0) u = roundGrow(u, st.grow);
      polys = fromC(u);
      if (st.fill) polys = polys.filter(p => !polys.some(q => q !== p && inPoly(p.pts[0], q.pts)));
      const c = cv.getContext('2d');
      c.clearRect(0, 0, CW, CH);
      c.beginPath();
      for (const p of polys) { p.pts.forEach(([x, y], i) => { const X = (x - bb.x0 + pad + (st.grow > 0 ? 0 : 0)) * sc, Y = (y - bb.y0 + pad) * sc; i ? c.lineTo(X, Y) : c.moveTo(X, Y); }); c.closePath(); }
      c.fillStyle = st.op === 'grabado' ? 'rgba(0,0,0,0.8)' : 'rgba(224,48,30,0.15)'; c.fill('evenodd');
      c.strokeStyle = '#e0301e'; c.lineWidth = 1.4; c.stroke();
      const pieces = splitPieces(polys).length;
      status.textContent = `${pieces} pieza(s) y ${polys.length} contorno(s)` + (pieces === 1 ? ': todo el texto queda unido en una sola pieza.' : `: las letras no se tocan, quedan ${pieces} piezas sueltas. Sube «Engrosar» para unirlas.`);
    };
    const growRow = sliderRow('Engrosar para unir letras (mm)', 0, 4, 0.1, 0, v => { st.grow = v * unitMM / unitMM; compute(); }, v => v.toFixed(1));
    const fillCb = h('input', { type: 'checkbox' }); fillCb.onchange = () => { st.fill = fillCb.checked; compute(); };
    const opSel = h('select', { 'aria-label': 'Resultado' }, h('option', { value: 'corte' }, 'Cortar el contorno (rojo)'), h('option', { value: 'grabado' }, 'Grabar relleno (negro)'));
    opSel.onchange = () => { st.op = opSel.value; compute(); };
    const keepCb = h('input', { type: 'checkbox' }); keepCb.onchange = () => { st.keep = keepCb.checked; };
    const go = h('button', { class: 'primary' }, 'Soldar letras');
    go.onclick = () => {
      if (!polys.length) return;
      const o = importObject(nextName((s.name || 'Texto') + ' soldado'), polys.map(p => ({ ...p, op: st.op })), []);
      o.op = st.op;
      const list = listOf(s.id), i = list.indexOf(s);
      list.splice(st.keep ? i + 1 : i, st.keep ? 0 : 1, o);
      sel = new Set([o.id]);
      close(); checkpoint(); fullRender();
      msg('Letras soldadas: ahora es un dibujo editable (ya no cambia con el texto). Puedes mover sus puntos o darle contorno.');
    };
    const side = h('div', { class: 'imgtool-side' }, growRow.el,
      h('label', { class: 'check' }, fillCb, ' Rellenar los huecos de las letras (O, A, B…)'),
      h('label', {}, 'Resultado', opSel), h('label', { class: 'check' }, keepCb, ' Conservar el texto original'), status);
    dialog.append(h('h2', {}, 'Soldar letras'), h('p', { class: 'tip' }, 'Une las letras que se tocan o se enciman en un solo contorno, para que el láser no pase dos veces por el mismo lugar. Con «Engrosar» también une letras que quedan muy cerca.'),
      h('div', { class: 'imgtool' }, h('div', { class: 'imgtool-view' }, cv), side),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
    compute();
  }
  function ptsBoxAll(polys) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of polys) for (const [x, y] of p.pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } return { x0, y0, x1, y1 }; }

  function openBatch() {
    evaluateParams(); evaluateAll();
    if (!doc.shapes.length) { msg('Primero crea o abre un arte y escribe {{nombre}} en el texto que deseas personalizar.'); return; }
    if ([...sel].some(id => parentOf(id))) { msg('Selecciona el grupo completo del arte para crear el lote.'); return; }
    const base = JSON.parse(JSON.stringify(selectedRoots().length ? selectedRoots() : doc.shapes));
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-labelledby': 'batchTitle' });
    const names = h('textarea', { rows: '8', placeholder: 'María\nJosé\nAna', 'aria-label': 'Nombres, uno por línea' });
    const cols = h('input', { type: 'number', value: '3', min: '1', max: '30', step: '1' });
    const gap = h('input', { type: 'number', value: nice(5), min: '0', step: 'any' });
    const width = h('input', { type: 'number', value: '0', min: '0', step: 'any' });
    const status = h('p', { role: 'status', 'aria-live': 'polite' });
    const preview = svgEl('svg', { class: 'batch-preview', role: 'img', 'aria-label': 'Vista previa del lote' });
    const generate = h('button', { class: 'primary', disabled: '' }, 'Crear lote en el lienzo');
    let pending = null;
    let debounce;
    const refresh = () => {
      clearTimeout(debounce); pending = null; generate.disabled = true; preview.replaceChildren();
      try {
        const list = names.value.split(/\r?\n/).map(n => n.trim()).filter(Boolean);
        const generated = buildBatch(base, list, Number(cols.value), Number(gap.value) * unitMM, Number(width.value) * unitMM);
        const items = generated.flatMap(g => evalShape(g).items);
        const b = bboxOfItems(items);
        preview.setAttribute('viewBox', `${b.x - 3} ${b.y - 3} ${b.w + 6} ${b.h + 6}`);
        renderItems(items, preview, '', false);
        const over = b.w > doc.sheet.w || b.h > doc.sheet.h;
        status.textContent = `${list.length} diseños · ${fmt(b.w / unitMM, 2)} × ${fmt(b.h / unitMM, 2)} ${unitLabel()}.` + (over ? ' No cabe en una sola tabla: ajusta las columnas o exporta para repartir las piezas.' : ' Cabe en el área de trabajo.');
        pending = generated; generate.disabled = false;
      } catch (err) { status.textContent = err.message; }
    };
    const close = () => { clearTimeout(debounce); dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    generate.onclick = () => {
      refresh(); if (!pending) return;
      checkpoint();
      doc.batchOriginal = { shapes: JSON.parse(JSON.stringify(doc.shapes)), name: doc.name };
      doc.shapes = pending; doc.name = doc.name + ' · lote'; sel.clear();
      checkpoint(); fullRender(); fitView(); close(); msg('Lote creado. Cada nombre es un grupo editable. Puedes exportar SVG o DXF, guardar y deshacer.');
    };
    dialog.append(h('h2', { id: 'batchTitle' }, 'Un arte, muchos nombres'),
      h('p', {}, 'Usa {{nombre}} en uno o varios textos de tu arte. Se copiará la selección completa; sin selección se usará todo el lienzo.'),
      h('p', { class: 'tip' }, 'El lote reemplaza el lienzo. Puedes deshacer o recuperar el arte anterior desde este panel.'),
      h('label', {}, 'Nombres — uno por línea (hasta 300)', names),
      h('div', { class: 'batch-fields' }, h('label', {}, 'Columnas', cols), h('label', {}, `Separación (${unitLabel()})`, gap), h('label', {}, `Ancho máximo del texto (${unitLabel()})`, width)),
      h('p', { class: 'tip' }, 'Ancho 0 conserva el tamaño. El límite reduce textos normales largos; no modifica el grabado paramétrico de cajas o canastas. Los nombres repetidos crean copias repetidas.'), status, preview,
      h('div', { class: 'batch-actions' }, h('button', { onclick: close }, 'Cancelar'), generate));
    if (doc.batchOriginal) dialog.append(h('button', { onclick: () => {
      checkpoint(); doc.shapes = doc.batchOriginal.shapes; doc.name = doc.batchOriginal.name; delete doc.batchOriginal;
      sel.clear(); checkpoint(); fullRender(); fitView(); close();
    } }, 'Recuperar arte anterior al último lote'));
    for (const input of [names, cols, gap, width]) input.addEventListener('input', () => { pending = null; generate.disabled = true; clearTimeout(debounce); debounce = setTimeout(refresh, 180); });
    document.body.append(dialog); dialog.showModal(); names.focus(); refresh();
  }
  $('#btnBatch').onclick = openBatch;
  $('#btnNest').onclick = openNest;
  $('#btnCount').onclick = openFit;

  /* ================= Acciones ================= */
  // Al borrar figuras se borran también las medidas tomadas sobre ellas
  function boxOfShape(id) { const ev = evalCache.get(id); return ev ? bboxOfItems(ev.items) : null; }
  function dropMeasuresOf(ids) {
    if (!(doc.measures || []).length) return 0;
    const gone = [...ids].map(boxOfShape).filter(Boolean);
    if (!gone.length) return 0;
    const keep = allShapes().filter(x => !ids.has(x.id)).map(x => boxOfShape(x.id)).filter(Boolean);
    const tol = 0.5, inside = (b, q) => q[0] >= b.x - tol && q[0] <= b.x + b.w + tol && q[1] >= b.y - tol && q[1] <= b.y + b.h + tol;
    const orphan = q => gone.some(b => inside(b, q)) && !keep.some(b => inside(b, q));
    const before = doc.measures.length;
    doc.measures = doc.measures.filter(m => !(m.kind === 'dos' ? orphan(m.a) || orphan(m.b) : orphan(m.p)));
    return before - doc.measures.length;
  }
  function deleteSel() {
    if (!sel.size) return;
    if ([...sel].some(id => (byId(id) || {}).locked)) { msg('Hay figuras bloqueadas: desbloquéalas (candado) para borrarlas.'); return; }
    dropMeasuresOf(new Set(sel));
    for (const id of sel) {
      const list = listOf(id), s = byId(id);
      if (s && list.includes(s)) list.splice(list.indexOf(s), 1);
    }
    sel.clear();
    checkpoint(); fullRender();
  }
  const cloneShape = s => {
    const c = JSON.parse(JSON.stringify(s));
    const reid = x => { x.id = uid(); (x.children || []).forEach(reid); };
    reid(c);
    return c;
  };
  /* ----- Copiar, cortar y pegar (Cmd+C / Cmd+X / Cmd+V; también pega SVG e imágenes de otros programas) ----- */
  const CLIP_KEY = 'creaciones-evergreen:clip';
  let clipboardData = null, pasteCount = 0;
  function walkShapes(list, fn) { for (const s of list) { fn(s); if (s.children) walkShapes(s.children, fn); } }
  function copySel(cut) {
    const roots = selectedRoots();
    if (!roots.length) { msg('Elige primero lo que quieres copiar.'); return; }
    const shapes = roots.map(s => JSON.parse(JSON.stringify(s)));
    const assets = {}, used = [];
    walkShapes(shapes, s => {
      for (const k of ['asset', 'grabadoLogo']) if (s.p[k] && doc.assets && doc.assets[s.p[k]]) assets[s.p[k]] = doc.assets[s.p[k]];
      used.push(...Object.values(s.p).map(String));
    });
    // Parámetros que usan las figuras (y los que esos usan), para poder pegar en otro diseño
    const params = [], seen = new Set();
    const add = text => { for (const q of doc.params) if (!seen.has(q.name) && wordRe(q.name).test(text)) { seen.add(q.name); params.push({ name: q.name, expr: q.expr }); add(q.expr); } };
    add(used.join(' '));
    clipboardData = { shapes, assets: JSON.parse(JSON.stringify(assets)), params, units: doc.units };
    pasteCount = 0;
    try { localStorage.setItem(CLIP_KEY, JSON.stringify(clipboardData)); } catch (e) { /* si no cabe, queda solo en memoria */ }
    msg(`${shapes.length} figura(s) ${cut ? 'cortada(s)' : 'copiada(s)'}. Pega con Cmd+V (Cmd+Mayús+V pega en el mismo lugar).`);
    if (cut) deleteSel();
  }
  function pasteClip(inPlace) {
    let cd = clipboardData;
    if (!cd) { try { cd = JSON.parse(localStorage.getItem(CLIP_KEY) || 'null'); } catch (e) { cd = null; } }
    if (!cd || !Array.isArray(cd.shapes) || !cd.shapes.length) { msg('No hay nada copiado todavía: elige figuras y pulsa Cmd+C.'); return; }
    for (const q of cd.params || []) if (!doc.params.some(x => x.name === q.name)) doc.params.push({ name: q.name, expr: q.expr });
    doc.assets = doc.assets || {};
    for (const [id, a] of Object.entries(cd.assets || {})) if (!doc.assets[id]) doc.assets[id] = JSON.parse(JSON.stringify(a));
    pasteCount++;
    const off = inPlace ? 0 : parseFloat(nice(10)) * unitMM * pasteCount;
    const added = [];
    for (const src of cd.shapes) {
      if (!TYPES[src.type]) continue;
      const c = cloneShape(src);
      if (off) moveShape(c, src.p, off, off);
      doc.shapes.push(c);
      added.push(c);
    }
    if (!added.length) return;
    sel = new Set(added.map(c => c.id));
    checkpoint(); fullRender();
    msg(`${added.length} figura(s) pegada(s)` + (cd.units && cd.units !== doc.units ? '. Ojo: se copiaron con otras unidades; revisa las medidas.' : '.'));
  }
  // Pegar desde el portapapeles del sistema: SVG, imágenes o texto SVG
  document.addEventListener('paste', async e => {
    if (document.querySelector('dialog[open]')) return;
    const t = e.target;
    if (t && t.matches && t.matches('input, textarea, select, [contenteditable]')) return;
    const dt = e.clipboardData;
    if (!dt) return;
    const files = [...(dt.files || [])].filter(f => /^image\//.test(f.type) || /\.(svg|dxf)$/i.test(f.name));
    const text = dt.getData('text/plain') || '';
    e.preventDefault();
    try {
      if (files.length) { for (const f of files) await importFile(f); return; }
      if (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) { await importFile(new File([text], 'pegado.svg', { type: 'image/svg+xml' })); return; }
    } catch (err) { msg('No se pudo pegar eso: ' + err.message); return; }
    pasteClip(false);
  });

  /* ----- Voltear (espejo) ----- */
  function flipSelection(axis) {
    evaluateParams(); evaluateAll();
    const roots = selectedRoots().filter(s => evalCache.get(s.id) && evalCache.get(s.id).bbox);
    if (!roots.length) { msg('Elige primero lo que quieres voltear.'); return; }
    const b = unionBox(roots.map(s => evalCache.get(s.id).bbox));
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const fp = ([x, y]) => axis === 'x' ? [2 * cx - x, y] : [x, 2 * cy - y];
    let texts = 0;
    const made = [];
    for (const s of roots) {
      const items = evalCache.get(s.id).items;
      const polys = items.flatMap(it => it.polys.map(p => ({ closed: p.closed, op: it.op, pts: p.pts.map(fp) })));
      const tx = items.flatMap(it => it.texts.map(t => ({ ...t, op: it.op, ...(() => { const [x, y] = fp([t.x, t.y]); return { x, y }; })() })));
      texts += tx.length;
      if (items.some(it => (it.images || []).length)) { msg('Las imágenes (PNG/JPG) no se pueden voltear aquí: voltea el archivo original.'); return; }
      if (!polys.length && !tx.length) continue;
      const o = importObject(s.name || 'Figura', polys, tx);
      if (polys.length === 0 || new Set(polys.map(p => p.op)).size === 1) o.op = s.op;
      const list = listOf(s.id), i = list.indexOf(s);
      list.splice(i, 1, o);
      made.push(o);
    }
    sel = new Set(made.map(o => o.id));
    checkpoint(); fullRender();
    msg(`${made.length} figura(s) volteada(s) ${axis === 'x' ? 'de izquierda a derecha' : 'de arriba abajo'}; ahora son dibujos editables.` + (texts ? ' Los textos cambian de lugar pero sus letras no se invierten.' : ''));
  }
  function flipSection() {
    return [h('div', { class: 'insp-sub' }, 'Voltear (espejo)'),
      h('div', { class: 'btn-grid' },
        h('button', { title: 'Espejo de izquierda a derecha', onclick: () => flipSelection('x') }, 'Voltear ↔'),
        h('button', { title: 'Espejo de arriba abajo', onclick: () => flipSelection('y') }, 'Voltear ↕'))];
  }

  function duplicateSel() {
    if (!sel.size) return;
    const off = parseFloat(nice(10)) * unitMM;
    const copies = [];
    for (const id of sel) {
      const s = byId(id); if (!s) continue;
      const c = cloneShape(s);
      c.name = s.name + ' copia';
      moveShape(c, s.p, off, off);
      const list = listOf(id);
      list.splice(list.indexOf(s) + 1, 0, c);
      copies.push(c);
    }
    sel = new Set(copies.map(c => c.id));
    checkpoint(); fullRender();
  }
  function nudge(dx, dy) {
    for (const id of sel) { const s = byId(id); if (s && !s.locked) moveShape(s, { ...s.p }, dx, dy); }
    checkpoint(); liveRender(); buildInspector();
  }
  function reorder(dir) {
    if (sel.size !== 1) return;
    const id = [...sel][0], list = listOf(id), s = byId(id), i = list.indexOf(s), j = i + dir;
    if (j < 0 || j >= list.length) return;
    list.splice(i, 1); list.splice(j, 0, s);
    checkpoint(); fullRender();
  }

  function groupSel(mode) {
    const shapes = [...sel].map(byId).filter(Boolean);
    if (shapes.length < 2 && mode !== 'grupo') { msg('Selecciona al menos dos figuras.'); return; }
    if (!shapes.length) return;
    let list = listOf(shapes[0].id);
    let members = list.filter(s => sel.has(s.id)); // en el orden de la lista (el de abajo primero)
    let moved = false;
    if (members.length !== shapes.length) {
      if (mode !== 'grupo') { msg('Para combinar (unir, restar…), los objetos deben estar en el mismo nivel.'); return; }
      // Agrupar figuras de distintos niveles: las que están dentro de otra elegida se quedan con ella; el resto sale de su grupo
      const inSel = s => { let p = parentOf(s.id); while (p) { if (sel.has(p.id)) return true; p = parentOf(p.id); } return false; };
      const top = shapes.filter(s => !inSel(s));
      const depth = s => { let d = 0, p = parentOf(s.id); while (p) { d++; p = parentOf(p.id); } return d; };
      const shallow = top.reduce((m, s) => depth(s) < depth(m) ? s : m, top[0]);   // el grupo nuevo queda en el nivel más cercano a la raíz
      list = listOf(shallow.id);
      members = [...top.filter(s => listOf(s.id) === list).sort((x, y) => list.indexOf(x) - list.indexOf(y)), ...top.filter(s => listOf(s.id) !== list)];
      moved = members.some(m => listOf(m.id) !== list);
      const leaving = members.filter(m => listOf(m.id) !== list).map(m => parentOf(m.id)).filter(p => p && p.type === 'group' && (p.p.mode || 'grupo') !== 'grupo');
      if (leaving.length && !confirm(`«${leaving[0].name}» combina figuras (${leaving[0].p.mode}). Al agrupar, las figuras elegidas salen de esa combinación y la forma puede cambiar (Deshacer lo repone). ¿Continuar?`)) return;
    }
    if (mode !== 'grupo' && members.every(s => TYPES[s.type].open)) { msg('Unir y restar funcionan con figuras cerradas (no líneas ni texto).'); return; }
    const at = Math.min(...members.map(m => list.indexOf(m)).filter(i => i >= 0));
    const label = { grupo: 'Grupo', unir: 'Unión', restar: 'Resta', intersectar: 'Intersección', excluir: 'Exclusión' }[mode];
    const g = { id: uid(), type: 'group', name: nextName(label), op: OPS[members[0].op] ? members[0].op : 'corte', p: { mode, x: '0', y: '0', rot: '0' }, children: members };
    for (const m of members) { const l = listOf(m.id); l.splice(l.indexOf(m), 1); }
    list.splice(Math.min(at, list.length), 0, g);
    sel = new Set([g.id]);
    checkpoint(); fullRender();
    if (moved) msg('Se agruparon figuras que estaban en distintos niveles: las que estaban dentro de otro grupo salieron de él.');
    if (mode === 'restar') msg(`"${members[0].name}" es la pieza; las demás figuras se recortan de ella.`);
  }
  // Unir y marcar (Weld and Score): el contorno de la unión se corta, y el contorno de cada figura o letra queda marcado por dentro
  function weldAndScore() {
    const shapes = [...sel].map(byId).filter(Boolean);
    if (shapes.length < 2) { msg('Selecciona al menos dos figuras (por ejemplo un marco y un texto).'); return; }
    const list = listOf(shapes[0].id), members = list.filter(s => sel.has(s.id));
    if (members.length !== shapes.length) { msg('Para unir y marcar, las figuras deben estar en el mismo nivel (no una dentro de un grupo).'); return; }
    if (members.every(s => TYPES[s.type].open)) { msg('Funciona con figuras cerradas y texto (no con líneas).'); return; }
    const mark = x => { x.op = 'marcado'; (x.children || []).forEach(mark); };
    const scores = members.map(m => { const c = cloneShape(m); c.name = 'Marcado: ' + (m.name || m.type); mark(c); return c; });
    const at = Math.min(...members.map(m => list.indexOf(m)));
    for (const m of members) list.splice(list.indexOf(m), 1);
    const weld = { id: uid(), type: 'group', name: nextName('Unión'), op: 'corte', p: { mode: 'unir', x: '0', y: '0', rot: '0' }, children: members };
    const g = { id: uid(), type: 'group', name: nextName('Unión y marcado'), op: 'corte', p: { mode: 'grupo', x: '0', y: '0', rot: '0' }, children: [weld, ...scores] };
    list.splice(Math.min(at, list.length), 0, g);
    sel = new Set([g.id]);
    checkpoint(); fullRender();
    msg('Unido: el contorno de afuera se corta y cada figura o letra queda marcada por dentro. Las letras de texto necesitan su tipografía cargada (si no se ven, espera un segundo).');
  }
  function ungroupSel() {
    const boxes = [...sel].map(byId).filter(s => s && SEPARABLE.has(s.type));
    if (boxes.length) {
      if (!confirm(`Desagrupar convierte ${boxes.length > 1 ? 'estas cajas' : `«${boxes[0].name}»`} en piezas sueltas: ya no podrás cambiar los dedos, los anillos ni las medidas con parámetros.\n\nSi cambias de opinión, el botón «Volver a la caja con parámetros» (o Deshacer) la repone.\n\n¿Desagrupar?`)) return;
      separateMany(boxes); return;
    }
    const groups = [...sel].map(byId).filter(s => s && s.type === 'group');
    if (!groups.length) return;
    const newSel = new Set();
    // Conservar los efectos hasta que puedan transferirse sin alterar las piezas.
    if (groups.some(g => (num(g, 'rot', 0) || 0) !== 0 || (g.p.rep && g.p.rep !== 'no') || (g.p.off && len(g, 'off')) || (g.p.mode && g.p.mode !== 'grupo'))) {
      msg('Este grupo tiene efectos. Se conserva para no cambiar el diseño; edita sus piezas con doble clic.'); return;
    }
    let lost = false;
    for (const g of groups) {
      const list = listOf(g.id), at = list.indexOf(g);
      const gx = len(g, 'x'), gy = len(g, 'y');
      if ((num(g, 'rot', 0) || 0) !== 0 || (g.p.rep && g.p.rep !== 'no') || (g.p.off && len(g, 'off'))) lost = true;
      for (const c of g.children || []) {
        if ((gx || gy) && Number.isFinite(gx) && Number.isFinite(gy)) moveShape(c, { ...c.p }, gx, gy);
        newSel.add(c.id);
      }
      list.splice(at, 1, ...(g.children || []));
    }
    sel = newSel;
    checkpoint(); fullRender();
    if (lost) msg('Se desagrupó. La rotación, el contorno o la repetición del grupo no se pasan a cada objeto.');
  }

  /* ================= Orden de corte y simulación del láser ================= */
  const shoelace = pts => { let a = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]); return Math.abs(a / 2); };
  const ptsBox = pts => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } return { x0, y0, x1, y1 }; };
  // Contornos en el orden en que conviene cortarlos: primero lo de adentro (líneas, agujeros), después el contorno de cada pieza; pieza por pieza, de izquierda a derecha y de arriba abajo
  function orderContours(group) {
    // Los tramos de un contorno con puentes forman un solo contorno (se cortan juntos, al final de la pieza)
    const byRef = new Map(), cs = [];
    for (const it of group) for (const p of it.polys) {
      if (p.pts.length < 2) continue;
      if (p.ref) {
        const key = p.refId + '|' + p.ref[0].join(',');
        let c = byRef.get(key);
        if (!c) { c = { pieces: [], b: ptsBox(p.ref), area: shoelace(p.ref), contain: p.ref, test: p.pts[0], kids: [], parent: null, solid: true }; byRef.set(key, c); cs.push(c); }
        c.pieces.push(p);
      } else cs.push({ pieces: [p], b: ptsBox(p.pts), area: p.closed ? shoelace(p.pts) : 0, contain: p.pts, test: p.pts[0], kids: [], parent: null, solid: !!(p.closed && p.pts.length >= 3) });
    }
    const closed = cs.filter(c => c.solid);
    const place = c => ({ row: Math.round(c.b.y0 / 25), x: c.b.x0 });
    const byPos = (a, b) => { const A = place(a), B = place(b); return A.row - B.row || A.x - B.x; };
    if (closed.length > 800) return cs.sort((a, b) => a.area - b.area).flatMap(c => c.pieces);
    for (const c of cs) {
      let best = null;
      for (const d of closed) {
        if (d === c || d.b.x0 > c.b.x0 + 1e-6 || d.b.y0 > c.b.y0 + 1e-6 || d.b.x1 < c.b.x1 - 1e-6 || d.b.y1 < c.b.y1 - 1e-6) continue;
        if (c.solid && d.area <= c.area) continue;
        if (!inPoly(c.test, d.contain)) continue;
        if (!best || d.area < best.area) best = d;
      }
      if (best) { c.parent = best; best.kids.push(c); }
    }
    const out = [], visit = c => { for (const k of c.kids.sort(byPos)) visit(k); out.push(...c.pieces); };
    for (const r of cs.filter(c => !c.parent).sort(byPos)) visit(r);
    return out;
  }
  // Todo lo que hace el láser, en orden: grabado, marcado y corte
  function laserSequence() {
    const { items } = exportItems(), seq = [];
    for (const op of ['grabado', 'marcado', 'corte']) {
      const group = items.filter(it => it.op === op);
      if (!group.length) continue;
      if (op === 'grabado') {
        const sorted = group.slice().sort((a, b) => { const A = bboxOfItems([a]) || { x: 0, y: 0 }, B = bboxOfItems([b]) || { x: 0, y: 0 }; return Math.round(A.y / 25) - Math.round(B.y / 25) || A.x - B.x; });
        for (const it of sorted) for (const p of it.polys) seq.push({ op, pts: p.pts, closed: p.closed });
      } else for (const p of (doc.cutOrder === 'lista' ? group.flatMap(it => it.polys) : orderContours(group))) seq.push({ op, pts: p.pts, closed: p.closed });
    }
    return seq;
  }
  function openSimulation() {
    evaluateParams(); evaluateAll();
    const seq = laserSequence();
    if (!seq.length) { msg('No hay nada que cortar o grabar todavía.'); return; }
    const dialog = h('dialog', { class: 'batch-dialog imgtool-dialog', 'aria-label': 'Simulación del láser' });
    const close = () => { running = false; cancelAnimationFrame(raf); dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const all = seq.flatMap(s => s.pts), b = ptsBox(all), pad = 6;
    const W = 900, sc = Math.min(W / (b.x1 - b.x0 + 2 * pad), 560 / (b.y1 - b.y0 + 2 * pad)), CW = Math.round((b.x1 - b.x0 + 2 * pad) * sc), CH = Math.round((b.y1 - b.y0 + 2 * pad) * sc);
    const cv = h('canvas', { class: 'imgtool-canvas', width: String(CW), height: String(CH) });
    const tx = x => (x - b.x0 + pad) * sc, ty = y => (y - b.y0 + pad) * sc;
    // longitudes
    const lens = seq.map(s => { let L = 0; for (let i = 1; i < s.pts.length; i++) L += Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]); if (s.closed) L += Math.hypot(s.pts[0][0] - s.pts[s.pts.length - 1][0], s.pts[0][1] - s.pts[s.pts.length - 1][1]); return L; });
    const cutLen = lens.reduce((a, l, i) => a + (seq[i].op === 'corte' ? l : 0), 0), markLen = lens.reduce((a, l, i) => a + (seq[i].op === 'marcado' ? l : 0), 0);
    const engArea = seq.reduce((a, s) => a + (s.op === 'grabado' && s.closed ? shoelace(s.pts) : 0), 0);
    const inp = (v, min) => h('input', { type: 'number', min: String(min), step: 'any', value: String(v) });
    const vCut = inp(10, 0.1), vEng = inp(150, 1), vMove = inp(300, 10), dens = inp(0.1, 0.02);
    const timeEl = h('p', { class: 'tip' }), progEl = h('p', { role: 'status', 'aria-live': 'polite' });
    const estimate = () => {
      const travel = seq.reduce((a, s, i) => i ? a + Math.hypot(s.pts[0][0] - seq[i - 1].pts[seq[i - 1].pts.length - 1][0], s.pts[0][1] - seq[i - 1].pts[seq[i - 1].pts.length - 1][1]) : a, 0);
      const secs = cutLen / +vCut.value + markLen / +vCut.value + (engArea / +dens.value) / +vEng.value + travel / +vMove.value;
      timeEl.textContent = `Corte: ${fmt(cutLen / unitMM, isInch() ? 1 : 0)} ${unitLabel()} · ${seq.length} trazo(s) · tiempo aproximado ${secs >= 90 ? fmt(secs / 60, 1) + ' min' : Math.round(secs) + ' s'} (cambia las velocidades para tu madera).`;
    };
    for (const e of [vCut, vEng, vMove, dens]) e.oninput = estimate;
    estimate();
    let idx = 0, along = 0, running = false, raf = 0, speed = 60, showNum = false;
    const drawAll = () => {
      const c = cv.getContext('2d');
      c.clearRect(0, 0, CW, CH);
      c.strokeStyle = '#999'; c.setLineDash([6, 4]); c.strokeRect(tx(0), ty(0), doc.sheet.w * sc, doc.sheet.h * sc); c.setLineDash([]);
      const trace = (s, upto) => {
        c.beginPath();
        let rem = upto;
        s.pts.forEach(([x, y], i) => {
          if (!i) { c.moveTo(tx(x), ty(y)); return; }
          const px = s.pts[i - 1][0], py = s.pts[i - 1][1], d = Math.hypot(x - px, y - py);
          if (rem >= d) { c.lineTo(tx(x), ty(y)); rem -= d; } else if (rem > 0) { const t = rem / d; c.lineTo(tx(px + (x - px) * t), ty(py + (y - py) * t)); rem = 0; }
        });
        if (s.closed && rem > 0) c.closePath();
        c.stroke();
      };
      seq.forEach((s, i) => {
        if (i > idx) { c.globalAlpha = 0.18; c.strokeStyle = s.op === 'corte' ? '#e0301e' : s.op === 'grabado' ? '#222' : '#2c7be5'; c.lineWidth = 1; trace(s, Infinity); c.globalAlpha = 1; return; }
        c.strokeStyle = s.op === 'corte' ? '#e0301e' : s.op === 'grabado' ? '#111' : '#2c7be5'; c.lineWidth = s.op === 'grabado' ? 1.4 : 1.8;
        trace(s, i < idx ? Infinity : along);
      });
      if (showNum) { c.fillStyle = '#1a6b3c'; c.font = '11px sans-serif'; seq.forEach((s, i) => c.fillText(String(i + 1), tx(s.pts[0][0]) + 2, ty(s.pts[0][1]) - 2)); }
      // posición del láser
      const s = seq[Math.min(idx, seq.length - 1)];
      let rem = along, px = s.pts[0][0], py = s.pts[0][1];
      for (let i = 1; i < s.pts.length; i++) { const d = Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]); if (rem <= d) { const t = d ? rem / d : 0; px = s.pts[i - 1][0] + (s.pts[i][0] - s.pts[i - 1][0]) * t; py = s.pts[i - 1][1] + (s.pts[i][1] - s.pts[i - 1][1]) * t; rem = -1; break; } rem -= d; px = s.pts[i][0]; py = s.pts[i][1]; }
      c.fillStyle = '#ff2d55'; c.beginPath(); c.arc(tx(px), ty(py), 5, 0, 7); c.fill();
      progEl.textContent = `Trazo ${Math.min(idx + 1, seq.length)} de ${seq.length} · ${seq[Math.min(idx, seq.length - 1)].op === 'corte' ? 'corte' : seq[Math.min(idx, seq.length - 1)].op}`;
    };
    const frame = () => {
      if (!running) return;
      along += speed * 0.4 / sc * 8;
      while (idx < seq.length && along >= lens[idx]) { along -= lens[idx]; idx++; }
      if (idx >= seq.length) { idx = seq.length - 1; along = lens[idx]; running = false; playBtn.textContent = 'Reproducir otra vez'; drawAll(); return; }
      drawAll(); raf = requestAnimationFrame(frame);
    };
    const playBtn = h('button', { class: 'primary' }, 'Reproducir');
    playBtn.onclick = () => {
      if (running) { running = false; playBtn.textContent = 'Continuar'; return; }
      if (idx >= seq.length - 1 && along >= lens[seq.length - 1]) { idx = 0; along = 0; }
      running = true; playBtn.textContent = 'Pausa'; raf = requestAnimationFrame(frame);
    };
    const resetBtn = h('button', { onclick: () => { running = false; idx = 0; along = 0; playBtn.textContent = 'Reproducir'; drawAll(); } }, 'Reiniciar');
    const sp = sliderRow('Velocidad de la animación', 1, 300, 1, speed, v => { speed = v; });
    const num2 = h('input', { type: 'checkbox' }); num2.onchange = () => { showNum = num2.checked; drawAll(); };
    const orderSel = h('select', { 'aria-label': 'Orden de corte' }, h('option', { value: 'auto' }, 'Agujeros primero, pieza por pieza (recomendado)'), h('option', { value: 'lista' }, 'Como están en el diseño'));
    orderSel.value = doc.cutOrder || 'auto';
    orderSel.onchange = () => { doc.cutOrder = orderSel.value; checkpoint(); close(); openSimulation(); };
    const side = h('div', { class: 'imgtool-side' }, progEl, h('label', {}, 'Orden de corte', orderSel), sp.el, h('label', { class: 'check' }, num2, ' Mostrar el número de cada trazo'),
      h('div', { class: 'insp-sub' }, 'Tiempo aproximado'), h('label', {}, `Velocidad de corte (${isInch() ? 'in/s' : 'mm/s'} aprox.)`, vCut), h('label', {}, 'Velocidad de grabado (mm/s)', vEng), h('label', {}, 'Separación de líneas del grabado (mm)', dens), h('label', {}, 'Velocidad de desplazamiento (mm/s)', vMove), timeEl);
    dialog.append(h('h2', {}, 'Simulación del láser'), h('p', { class: 'tip' }, 'Así recorrerá el láser tu diseño: primero el grabado, después el marcado y al final el corte (lo de adentro antes que el contorno de cada pieza).'),
      h('div', { class: 'imgtool' }, h('div', { class: 'imgtool-view' }, cv), side), h('div', { class: 'dialog-actions' }, resetBtn, playBtn, h('button', { onclick: close }, 'Cerrar')));
    document.body.append(dialog); dialog.showModal();
    drawAll();
  }

  /* ================= Archivos ================= */
  function download(filename, text, type) {
    const blob = new Blob([text], { type });
    const a = h('a', { href: URL.createObjectURL(blob), download: filename });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const safeName = () => (doc.name || 'diseño').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'diseño';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Todas las piezas finales, listas para exportar
  function exportItems() {
    evaluateParams(); evaluateAll();
    const items = doc.shapes.filter(s => !s.hidden).flatMap(s => (evalCache.get(s.id) || { items: [] }).items);
    const bad = doc.shapes.filter(s => !s.hidden).length - doc.shapes.filter(s => !s.hidden && evalCache.has(s.id)).length;
    return { items, bad, bbox: bboxOfItems(items) };
  }

  function exportSVG(opts) {
    let { items, bad, bbox: b } = exportItems();
    const sh = opts && opts.sheet !== undefined ? sheetItems(opts.sheet) : null;
    if (sh) { items = sh.items; b = bboxOfItems(items); }
    if (!b) { msg('No hay nada que exportar.'); return; }
    const m = 1;
    const x = b.x - m, y = b.y - m, w = b.w + 2 * m, hgt = b.h + 2 * m;
    const STROKE = { corte: '#FF0000', grabado: '#000000', marcado: '#0000FF' };
    // El SVG siempre sale en mm reales: xTool Creative Space lo importa al tamaño exacto.
    const out = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${r4(w)}mm" height="${r4(hgt)}mm" viewBox="${r4(x)} ${r4(y)} ${r4(w)} ${r4(hgt)}">`,
      `<!-- ${esc(doc.name)} · Evergreen Love Studio · rojo = corte, negro = grabado, azul = marcado -->`,
      ...(materialNote() ? [`<!-- ${esc(materialNote())} -->`] : []),
      // Copia del diseño editable: al abrir este SVG en Evergreen Love Studio se recupera todo (los programas de corte la ignoran)
      `<metadata id="evergreen-love-studio">${designPayload()}</metadata>`,
    ];
    const autoOrder = doc.cutOrder !== 'lista';
    for (const op of autoOrder ? ['grabado', 'marcado', 'corte'] : Object.keys(OPS)) {
      const group = items.filter(it => it.op === op);
      if (!group.length) continue;
      out.push(`<g id="${op}">`);
      const line = `fill="none" stroke="${STROKE[op]}" stroke-width="0.1"`;
      for (const it of group) {
        const closed = it.polys.filter(p => p.closed), open = it.polys.filter(p => !p.closed);
        if (op === 'grabado') {
          if (closed.length) out.push(`<path d="${pathD(closed)}" fill="#000000" fill-rule="evenodd" stroke="none"/>`);
          if (open.length) out.push(`<path d="${pathD(open)}" ${line}/>`);
        } else if (it.polys.length && !autoOrder) {
          out.push(`<path d="${pathD(it.polys)}" ${line}/>`);
        }
        for (const t of it.texts) {
          const style = op === 'grabado' ? 'fill="#000000" stroke="none"' : line;
          const tr = t.rot ? ` transform="rotate(${r4(t.rot)} ${r4(t.x)} ${r4(t.y)})"` : '';
          const anchor = t.anchor === 'middle' ? ' text-anchor="middle"' : '';
          out.push(`<text x="${r4(t.x)}" y="${r4(t.y)}" font-size="${r4(t.size)}" font-family="Arial, Helvetica, sans-serif"${anchor} ${style}${tr}>${esc(t.str)}</text>`);
        }
        for (const g of it.images || []) {
          const tr = g.rot ? ` transform="rotate(${r4(g.rot)} ${r4(g.x)} ${r4(g.y)})"` : '';
          out.push(`<image x="${r4(g.x)}" y="${r4(g.y)}" width="${r4(g.w)}" height="${r4(g.h)}" preserveAspectRatio="none" href="${g.href}" xlink:href="${g.href}"${tr}/>`);
        }
      }
      if (autoOrder && op !== 'grabado') for (const c of orderContours(group)) out.push(`<path d="${pathD([c])}" fill="none" stroke="${STROKE[op]}" stroke-width="0.1"/>`);
      out.push('</g>');
    }
    out.push('</svg>');
    download(safeName() + (sh ? `-hoja-${opts.sheet + 1}` : '') + '.svg', out.join('\n'), 'image/svg+xml');
    msg(`SVG exportado: ${fmt(b.w / unitMM, 2)} × ${fmt(b.h / unitMM, 2)} ${unitLabel()}` + (bad ? ` (${bad} objeto(s) con error omitidos)` : ''));
  }

  // DXF (R12, en mm): capas CORTE (rojo), GRABADO (negro/blanco) y MARCADO (azul).
  function exportDXF(opts) {
    let { items, bad, bbox: b } = exportItems();
    const sh = opts && opts.sheet !== undefined ? sheetItems(opts.sheet) : null;
    if (sh) { items = sh.items; b = bboxOfItems(items); }
    const dx0 = sh ? sh.x0 : 0;
    if (!b) { msg('No hay nada que exportar.'); return; }
    const LAYERS = { corte: ['CORTE', 1], grabado: ['GRABADO', 7], marcado: ['MARCADO', 5] };
    let skippedImages = 0;
    const out = [];
    const g = (code, val) => { out.push(String(code), String(val)); };
    const dxfStr = s => s.replace(/[^\x20-\x7E]/g, c => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    // Copia del diseño editable en comentarios (código 999), que los programas de CAD y corte ignoran
    const payload = designPayload();
    g(999, 'Evergreen Love Studio: ' + dxfStr(doc.name || ''));
    if (materialNote()) g(999, dxfStr(materialNote()));
    for (let i = 0; i < payload.length; i += 200) g(999, 'ELS:' + payload.slice(i, i + 200));
    g(0, 'SECTION'); g(2, 'HEADER');
    g(9, '$ACADVER'); g(1, 'AC1009');
    g(9, '$INSUNITS'); g(70, 4);
    g(9, '$MEASUREMENT'); g(70, 1);
    g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'TABLES');
    g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
    g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0);
    g(0, 'ENDTAB');
    g(0, 'TABLE'); g(2, 'LAYER'); g(70, 3);
    for (const [name, color] of Object.values(LAYERS)) { g(0, 'LAYER'); g(2, name); g(70, 0); g(62, color); g(6, 'CONTINUOUS'); }
    g(0, 'ENDTAB');
    g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'ENTITIES');
    const autoOrder = doc.cutOrder !== 'lista', rank = { grabado: 0, marcado: 1, corte: 2 };
    const emitPoly = (layer, p) => {
      g(0, 'POLYLINE'); g(8, layer); g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, p.closed ? 1 : 0);
      for (const [x, y] of p.pts) { g(0, 'VERTEX'); g(8, layer); g(10, r4(x - dx0)); g(20, r4(-y)); g(30, 0); }
      g(0, 'SEQEND'); g(8, layer);
    };
    for (const it of autoOrder ? items.slice().sort((a, c) => rank[a.op] - rank[c.op]) : items) {
      const layer = LAYERS[it.op][0];
      if (!autoOrder || it.op === 'grabado') for (const p of it.polys) emitPoly(layer, p);
      for (const t of it.texts) {
        g(0, 'TEXT'); g(8, layer); g(10, r4(t.x - dx0)); g(20, r4(-t.y)); g(30, 0); g(40, r4(t.size * 0.7)); g(1, dxfStr(t.str)); g(50, r4(-t.rot));
        if (t.anchor === 'middle') { g(72, 1); g(11, r4(t.x - dx0)); g(21, r4(-t.y)); g(31, 0); }
      }
      skippedImages += (it.images || []).length;
    }
    if (autoOrder) for (const op of ['marcado', 'corte']) for (const c of orderContours(items.filter(i => i.op === op))) emitPoly(LAYERS[op][0], c);
    g(0, 'ENDSEC'); g(0, 'EOF');
    download(safeName() + (sh ? `-hoja-${opts.sheet + 1}` : '') + '.dxf', out.join('\r\n') + '\r\n', 'application/dxf');
    msg(`DXF exportado en mm: ${fmt(b.w, 1)} × ${fmt(b.h, 1)} mm` + (bad ? ` (${bad} objeto(s) con error omitidos)` : '')
      + (skippedImages ? '. El DXF no admite imágenes: para el logo en PNG/JPG usa Exportar SVG.' : ''));
  }

  // Copia de seguridad en .json (solo se abre en esta aplicación)
  function saveJsonFile() {
    download(safeName() + '.json', JSON.stringify(doc, null, 2), 'application/json');
    msg('Copia .json guardada en Descargas. Solo la abre esta aplicación; para xTool usa Guardar (SVG).');
  }
  // Guardar = SVG: se abre directo en xTool y, al abrirlo aquí, recupera el diseño editable (lleva una copia dentro)
  function saveFile() {
    evaluateParams(); evaluateAll();
    const { bbox } = exportItems();
    if (!bbox) { saveJsonFile(); return; }
    withFonts(exportSVG);
    msg(`Guardado «${safeName()}.svg» en Descargas: ábrelo en xTool o aquí para seguir editando.`, 8000);
  }

  function loadDoc(d) {
    if (!d || !Array.isArray(d.shapes) || !Array.isArray(d.params)) throw new Error('formato');
    const base = newDoc(d.units === 'in' ? 'in' : 'mm');
    const clean = s => {
      const c = { op: 'corte', ...s, id: s.id || uid(), p: { ...s.p } };
      if (!OPS[c.op] && !(c.type === 'import' && c.op === 'archivo')) c.op = 'corte';
      if (c.type === 'group') c.children = (s.children || []).filter(k => k && TYPES[k.type]).map(clean);
      return c;
    };
    doc = { ...base, ...d, sheet: { ...base.sheet, ...(d.sheet || {}) }, assets: { ...(d.assets || {}) } };
    doc.measures = (Array.isArray(d.measures) ? d.measures : []).filter(m => m && (m.kind === 'dos' ? Array.isArray(m.a) && Array.isArray(m.b) : m.kind === 'forma' && Array.isArray(m.p)))
      .map(m => ({ ...m, id: m.id || uid() }));
    doc.shapes = doc.shapes.filter(s => s && TYPES[s.type]).map(clean);
    sel.clear();
  }

  $('#fileInput').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (/\.(ai|eps|pdf|dwg|cdr|psd)$/i.test(file.name)) {
      const ext = (file.name.match(/\.(\w+)$/) || [, ''])[1].toUpperCase();
      msg(`Los archivos .${ext} no se pueden abrir aquí. Usa la versión .svg del mismo diseño (casi todos los diseños traen una). Si no la tiene, ábrelo en Illustrator o Inkscape y guárdalo como SVG.`, 15000);
      return;
    }
    // SVG, DXF e imágenes se importan como objetos editables dentro del diseño actual
    if (/\.(svg|dxf|png|jpe?g)$/i.test(file.name) || /^image\//.test(file.type)) {
      try { await importFile(file); } catch (err) { msg('No se pudo importar ese archivo: ' + err.message, 15000); }
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (parsed && parsed.app === 'evergreen-plantillas') { importUserTemplatesData(parsed); return; }
        checkpoint();
        loadDoc(parsed);
        checkpoint(); fullRender(); fitView();
        msg('Diseño abierto: ' + file.name);
        open3DIfSolid();
      } catch (err) { msg('No se pudo abrir ese archivo.'); }
    };
    reader.readAsText(file);
  });

  /* ================= Logos (SVG a trazos, PNG/JPG como imagen) ================= */
  function pickLogo(s) {
    const input = h('input', { type: 'file', accept: '.svg,image/svg+xml,image/png,image/jpeg' });
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      try {
        const asset = /svg/i.test(file.type) || /\.svg$/i.test(file.name) ? importSvgLogo(await file.text(), file.name) : await importImageLogo(file);
        const id = 'a' + uid();
        doc.assets = doc.assets || {};
        doc.assets[id] = asset;
        s.p.grabadoLogo = id;
        checkpoint(); fullRender();
        msg(`Logo cargado: ${file.name}`);
      } catch (e) { msg('No se pudo leer ese logo: ' + e.message); }
    });
    input.click();
  }

  // Convierte las figuras del SVG en trazos (normalizados a ancho 1) para grabar con relleno.
  function importSvgLogo(text, name) {
    const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
    const root = parsed.documentElement;
    if (!root || root.nodeName.toLowerCase() !== 'svg') throw new Error('no es un SVG válido');
    root.querySelectorAll('script, foreignObject, image').forEach(e => e.remove());
    for (const el of root.querySelectorAll('*')) for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
    // Contenedor fuera de pantalla (transparente, no oculto: así se puede medir cada figura)
    const host = h('div', { style: 'position:fixed;left:-20000px;top:0;width:1000px;height:1000px;opacity:0;pointer-events:none' });
    const svgNode = document.importNode(root, true);
    host.append(svgNode);
    document.body.append(host);
    const polys = [];
    try {
      for (const el of svgNode.querySelectorAll('path, rect, circle, ellipse, polygon, polyline, line')) {
        if (el.closest('defs, clipPath, mask, symbol, marker, pattern')) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const m = el.getCTM();
        if (!m) continue;
        polys.push(...svgShapePolys(el, m, 1, 0.3));
      }
    } finally { host.remove(); }
    if (!polys.length) throw new Error('no se encontraron figuras (si el logo tiene textos, conviértelos a trazos en tu programa de diseño)');
    const all = polys.flatMap(pl => pl.pts);
    const x0 = Math.min(...all.map(p => p[0])), y0 = Math.min(...all.map(p => p[1]));
    const W = Math.max(...all.map(p => p[0])) - x0 || 1, H = Math.max(...all.map(p => p[1])) - y0 || 1;
    const r5 = v => Math.round(v * 1e5) / 1e5;
    return {
      kind: 'vector', name, w: 1, h: H / W,
      polys: polys.map(pl => ({ closed: pl.closed, pts: pl.pts.map(([x, y]) => [r5((x - x0) / W), r5((y - y0) / W)]) })),
    };
  }

  // Imagen PNG/JPG: se reduce a máx. 1200 px para no hacer pesado el archivo del diseño.
  function importImageLogo(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('no se pudo leer'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('imagen no válida'));
        img.onload = () => {
          const k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve({ kind: 'image', name: file.name, w: c.width, h: c.height, href: c.toDataURL('image/png') });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ================= Importar SVG, DXF e imágenes como objetos editables ================= */
  const OP_BY_NAME = n => /grab|engrav/i.test(n) ? 'grabado' : /marc|score/i.test(n) ? 'marcado' : null;

  // Diseño completo en base64 (UTF-8) para guardarlo dentro de los archivos exportados
  function designPayload() {
    const bytes = new TextEncoder().encode(JSON.stringify(doc));
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function readPayload(b64) {
    const bin = atob(b64.replace(/\s+/g, ''));
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  // ¿El archivo fue exportado por esta aplicación? Devuelve el diseño guardado dentro
  function embeddedDesign(text, isDxf) {
    try {
      if (isDxf) {
        const parts = [], lines = text.split(/\r?\n/);
        for (let i = 0; i + 1 < lines.length; i++) if (lines[i].trim() === '999' && lines[i + 1].startsWith('ELS:')) parts.push(lines[i + 1].slice(4).trim());
        return parts.length ? readPayload(parts.join('')) : null;
      }
      const m = /<metadata id="evergreen-love-studio">([\s\S]*?)<\/metadata>/.exec(text);
      return m ? readPayload(m[1]) : null;
    } catch (e) { return null; }
  }

  // Si el diseño trae una caja (o maceta, canasta…), se abre directo en el estudio 3D
  function open3DIfSolid() {
    const solid = doc.shapes.find(x => ['box', 'taper', 'cone', 'basket', 'planter'].includes(x.type));
    if (solid) { sel = new Set([solid.id]); open3D(solid.id); }
  }
  async function importFile(file) {
    let asset;
    const isDxf = /\.dxf$/i.test(file.name), isSvg = /\.svg$/i.test(file.name) || /svg/.test(file.type);
    const text = isDxf || isSvg ? await file.text() : null;
    const design = text && embeddedDesign(text, isDxf);
    if (design && confirm(`"${file.name}" se hizo con Evergreen Love Studio.\n\nAceptar: abrirlo como diseño editable (con sus medidas, parámetros y opciones). Reemplaza el diseño actual; puedes volver con Deshacer.\nCancelar: agregarlo al diseño actual como figuras.`)) {
      checkpoint();
      loadDoc(design);
      checkpoint(); fullRender(); fitView();
      msg('Diseño abierto para editar: ' + file.name);
      open3DIfSolid();
      return;
    }
    if (isDxf && /^AC10\d\d/.test(text)) throw new Error('este «.dxf» en realidad es un archivo DWG de AutoCAD (formato binario) y la página no lo puede leer. Abre la versión .svg del mismo diseño, o en AutoCAD/LibreCAD guárdalo como DXF de texto');
    if (isDxf) asset = importDxf(text, file.name);
    else if (isSvg) asset = importSvgFile(text, file.name);
    else { asset = await importImageLogo(file); asset.realW = 50; }
    const id = 'a' + uid();
    doc.assets = doc.assets || {};
    doc.assets[id] = asset;
    // Se coloca a la derecha de lo que ya hay en el diseño
    evaluateParams(); evaluateAll();
    const b = unionBox([...evalCache.values()].map(r => r.bbox));
    const x = b ? b.x + b.w + 10 : 0, y = b ? b.y : 0;
    const w = asset.realW || 100;
    const s = {
      id: uid(), type: 'import', name: file.name.replace(/\.[^.]+$/, ''), op: asset.kind === 'image' ? 'grabado' : 'archivo',
      p: { asset: id, x: fmt(x / unitMM), y: fmt(y / unitMM), w: fmt(w / unitMM, 3), h: fmt(w * asset.h / asset.w / unitMM, 3), prop: 'si', rot: '0' },
    };
    doc.shapes.push(s);
    sel = new Set([s.id]);
    checkpoint(); fullRender(); fitView();
    const size = `${fmt(w / unitMM, 2)} × ${fmt(w * asset.h / asset.w / unitMM, 2)} ${unitLabel()}`;
    // Si el archivo trae varias piezas, cada una queda como objeto independiente (Deshacer las vuelve a juntar)
    const pieces = asset.kind === 'vector' ? splitPieces(asset.polys).length : 1;
    if (pieces > 1 && pieces <= 300) {
      const created = splitImport(s, false);
      if (created) {
        sel = new Set(created.map(c => c.id));
        checkpoint(); fullRender();
        msg(`Importado: ${file.name} · ${size} · ${created.length} piezas. Para verla armada en 3D, toca «Armar como caja en 3D…» a la derecha y elige qué cara es cada pieza.` + (asset.warning ? ` · ${asset.warning}` : ''), 12000);
        return;
      }
    }
    msg(`Importado: ${file.name} · ${size}` + (asset.kind === 'vector' ? ` · ${asset.polys.length} trazo(s)` : '') + (asset.warning ? ` · ${asset.warning}` : '') + ' · Toca «Vista 3D» para verlo con el grosor de la madera.', 9000);
  }

  // Normaliza trazos en mm a ancho 1 (para poder escalarlos) y guarda su tamaño real
  function vectorAsset(polys, name, extra = {}) {
    polys = polys.filter(pl => pl.pts.length >= 2);
    const texts = extra.texts || [];
    if (!polys.length && !texts.length) throw new Error('no se encontraron figuras');
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = ([x, y]) => { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; };
    for (const pl of polys) pl.pts.forEach(add);
    for (const t of texts) textCorners(t).forEach(add);
    const W = (x1 - x0) || 1, H = (y1 - y0) || 1;
    const r6 = v => Math.round(v * 1e6) / 1e6;
    return {
      kind: 'vector', name, w: 1, h: H / W, realW: W, realH: H, ox: x0, oy: y0, ...extra,
      polys: polys.map(pl => ({ closed: pl.closed, op: pl.op, pts: pl.pts.map(([x, y]) => [r6((x - x0) / W), r6((y - y0) / W)]) })),
      texts: texts.map(t => ({ ...t, x: r6((t.x - x0) / W), y: r6((t.y - y0) / W), size: r6(t.size / W) })),
    };
  }

  const MM_PER = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96 };
  // Color → operación: rojo = corte, azul = marcado, relleno oscuro sin trazo = grabado
  function opFromStyle(cs) {
    const rgb = c => { const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(c || ''); return m && (m[4] === undefined || +m[4] > 0) ? [+m[1], +m[2], +m[3]] : null; };
    const st = cs.stroke !== 'none' ? rgb(cs.stroke) : null, fl = cs.fill !== 'none' ? rgb(cs.fill) : null;
    const kind = ([r, g, b]) => r > 150 && g < 110 && b < 110 ? 'corte' : b > 150 && r < 110 && g < 160 ? 'marcado' : null;
    if (st) return kind(st) || 'corte';
    if (fl) { if (fl[0] > 240 && fl[1] > 240 && fl[2] > 240) return null; return kind(fl) || 'grabado'; }
    return 'corte';
  }

  // Lee la geometría de un elemento SVG directamente (rápido aun con miles de trazos) y la aplana en polilíneas.
  // m: matriz del elemento (getCTM); k: factor a mm; tolMM: precisión de las curvas.
  function svgShapePolys(el, m, k, tolMM) {
    const A = (n, d = 0) => { const v = parseFloat(el.getAttribute(n)); return Number.isFinite(v) ? v : d; };
    let d = '';
    switch (el.nodeName.toLowerCase()) {
      case 'path': d = el.getAttribute('d') || ''; break;
      case 'rect': {
        const x = A('x'), y = A('y'), w = A('width'), hh = A('height');
        let rx = A('rx', NaN), ry = A('ry', NaN);
        if (!Number.isFinite(rx)) rx = Number.isFinite(ry) ? ry : 0;
        if (!Number.isFinite(ry)) ry = rx;
        rx = Math.min(rx, w / 2); ry = Math.min(ry, hh / 2);
        d = rx > 0 && ry > 0
          ? `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + hh - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + hh}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + hh - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`
          : `M${x} ${y}H${x + w}V${y + hh}H${x}Z`;
        break;
      }
      case 'circle': case 'ellipse': {
        const cx = A('cx'), cy = A('cy'), rx = el.nodeName === 'circle' ? A('r') : A('rx'), ry = el.nodeName === 'circle' ? A('r') : A('ry');
        d = `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
        break;
      }
      case 'line': d = `M${A('x1')} ${A('y1')}L${A('x2')} ${A('y2')}`; break;
      case 'polyline': case 'polygon': {
        const nums = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
        const pts = [];
        for (let i = 0; i + 1 < nums.length; i += 2) pts.push(`${nums[i]} ${nums[i + 1]}`);
        d = pts.length ? 'M' + pts.join('L') + (el.nodeName.toLowerCase() === 'polygon' ? 'Z' : '') : '';
        break;
      }
    }
    const scale = (Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1) * k;
    const out = flattenPathD(d, tolMM / scale);
    return out.map(pl => ({ closed: pl.closed, pts: pl.pts.map(([x, y]) => [(m.a * x + m.c * y + m.e) * k, (m.b * x + m.d * y + m.f) * k]) }))
      .filter(pl => pl.pts.length >= 2);
  }

  // Convierte el atributo "d" de un path SVG en polilíneas (líneas, curvas de Bézier y arcos, absolutos y relativos).
  function flattenPathD(d, tol) {
    const toks = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
    const out = [];
    let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, lc = null, lq = null, cur = null;
    const isNum = () => i < toks.length && !/^[a-zA-Z]$/.test(toks[i]);
    const num = () => parseFloat(toks[i++]);
    const flag = () => { const t = toks[i]; if (t.length > 1 && /^[01]/.test(t)) { toks[i] = t.slice(1); return +t[0]; } i++; return +t; };
    const start = (px, py) => { if (cur && cur.pts.length > 1) out.push(cur); cur = { closed: false, pts: [[px, py]] }; sx = px; sy = py; };
    const lineTo = (px, py) => { if (!cur) start(x, y); cur.pts.push([px, py]); };
    const cubic = (x1, y1, x2, y2, x3, y3) => {
      const L = Math.hypot(x1 - x, y1 - y) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
      const n = Math.max(2, Math.min(200, Math.ceil(Math.sqrt(L / (tol || 1e-3)))));
      for (let k = 1; k <= n; k++) {
        const t = k / n, u = 1 - t;
        lineTo(u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
      }
    };
    const arc = (rx, ry, phi, fa, fs, x2, y2) => {
      if (!rx || !ry) { lineTo(x2, y2); return; }
      rx = Math.abs(rx); ry = Math.abs(ry);
      const c = Math.cos(phi * DEG), s = Math.sin(phi * DEG);
      const dx = (x - x2) / 2, dy = (y - y2) / 2, x1p = c * dx + s * dy, y1p = -s * dx + c * dy;
      const lam = x1p * x1p / (rx * rx) + y1p * y1p / (ry * ry);
      if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
      const nu = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p, de = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
      let co = Math.sqrt(Math.max(0, nu / (de || 1)));
      if (fa === fs) co = -co;
      const cxp = co * rx * y1p / ry, cyp = -co * ry * x1p / rx;
      const cx = c * cxp - s * cyp + (x + x2) / 2, cy = s * cxp + c * cyp + (y + y2) / 2;
      const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
      let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
      if (!fs && dt > 0) dt -= 2 * Math.PI; else if (fs && dt < 0) dt += 2 * Math.PI;
      const R = Math.max(rx, ry), step = 2 * Math.acos(Math.max(-1, 1 - Math.min(tol / R, 1)));
      const n = Math.max(2, Math.min(720, Math.ceil(Math.abs(dt) / (step || 0.1))));
      for (let k = 1; k <= n; k++) {
        const t = t1 + dt * k / n;
        lineTo(cx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, cy + rx * Math.cos(t) * s + ry * Math.sin(t) * c);
      }
    };
    while (i < toks.length) {
      if (/^[a-zA-Z]$/.test(toks[i])) cmd = toks[i++];
      else if (!cmd) { i++; continue; }
      const rel = cmd !== cmd.toUpperCase(), C = cmd.toUpperCase();
      if (C === 'Z') {
        if (cur) { cur.closed = true; out.push(cur); cur = null; }
        x = sx; y = sy; lc = lq = null;
        continue;
      }
      do {
        const ox = rel ? x : 0, oy = rel ? y : 0;
        switch (C) {
          case 'M': { const px = num() + ox, py = num() + oy; start(px, py); x = px; y = py; cmd = rel ? 'l' : 'L'; lc = lq = null; break; }
          case 'L': { const px = num() + ox, py = num() + oy; lineTo(px, py); x = px; y = py; lc = lq = null; break; }
          case 'H': { const px = num() + ox; lineTo(px, y); x = px; lc = lq = null; break; }
          case 'V': { const py = num() + oy; lineTo(x, py); y = py; lc = lq = null; break; }
          case 'C': { const x1 = num() + ox, y1 = num() + oy, x2 = num() + ox, y2 = num() + oy, x3 = num() + ox, y3 = num() + oy; cubic(x1, y1, x2, y2, x3, y3); lc = [x2, y2]; lq = null; x = x3; y = y3; break; }
          case 'S': { const x1 = lc ? 2 * x - lc[0] : x, y1 = lc ? 2 * y - lc[1] : y, x2 = num() + ox, y2 = num() + oy, x3 = num() + ox, y3 = num() + oy; cubic(x1, y1, x2, y2, x3, y3); lc = [x2, y2]; lq = null; x = x3; y = y3; break; }
          case 'Q': case 'T': {
            let qx, qy;
            if (C === 'Q') { qx = num() + ox; qy = num() + oy; } else { qx = lq ? 2 * x - lq[0] : x; qy = lq ? 2 * y - lq[1] : y; }
            const x3 = num() + ox, y3 = num() + oy;
            cubic(x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y), x3 + 2 / 3 * (qx - x3), y3 + 2 / 3 * (qy - y3), x3, y3);
            lq = [qx, qy]; lc = null; x = x3; y = y3; break;
          }
          case 'A': { const rx = num(), ry = num(), phi = num(), fa = flag(), fs = flag(), px = num() + ox, py = num() + oy; arc(rx, ry, phi, fa, fs, px, py); x = px; y = py; lc = lq = null; break; }
          default: i++;
        }
      } while (isNum());
    }
    if (cur && cur.pts.length > 1) out.push(cur);
    // Si el trazo termina donde empezó, se considera cerrado
    for (const pl of out) {
      const a = pl.pts[0], b = pl.pts[pl.pts.length - 1];
      if (!pl.closed && pl.pts.length > 2 && Math.hypot(a[0] - b[0], a[1] - b[1]) < Math.max(tol * 2, 1e-6)) pl.closed = true;
      if (pl.closed && pl.pts.length > 2) { const z = pl.pts[pl.pts.length - 1]; if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-9) pl.pts.pop(); }
    }
    return out;
  }

  function importSvgFile(text, name) {
    const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
    const root = parsed.documentElement;
    if (!root || root.nodeName.toLowerCase() !== 'svg') throw new Error('no es un SVG válido');
    root.querySelectorAll('script, foreignObject').forEach(e => e.remove());
    for (const el of root.querySelectorAll('*')) for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
    // Tamaño real: width/height con unidades; sin unidades se toman como píxeles (96 por pulgada)
    const vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    // Los SVG de Illustrator usan «px» de 1/72 de pulgada (no de 1/96): si no, salen 25 % más chicos de lo que diseñó quien los hizo
    const illustrator = /Generator:\s*Adobe Illustrator/i.test(text);
    const pxMM = illustrator ? 25.4 / 72 : MM_PER.px;
    const dim = (attr, fallback) => {
      const m = /^([\d.]+)\s*(mm|cm|in|pt|pc|px)?$/.exec((root.getAttribute(attr) || '').trim());
      if (m && (!m[2] || m[2] === 'px')) return +m[1] * pxMM;
      return m ? +m[1] * MM_PER[m[2] || ''] : fallback * pxMM;
    };
    const wMM = dim('width', vb.length === 4 ? vb[2] : 1000), hMM = dim('height', vb.length === 4 ? vb[3] : 1000);
    root.setAttribute('width', wMM + 'mm'); root.setAttribute('height', hMM + 'mm');
    const host = h('div', { style: 'position:fixed;left:-30000px;top:0;opacity:0;pointer-events:none' });
    const svgNode = document.importNode(root, true);
    host.append(svgNode);
    document.body.append(host);
    const polys = [], texts = [];
    let skippedText = 0;
    try {
      // Textos: se conservan como texto (posición, tamaño, giro y operación según su color)
      for (const el of svgNode.querySelectorAll('text')) {
        if (el.closest('defs, clipPath, mask, symbol')) continue;
        const str = el.textContent.trim(), m = el.getCTM();
        if (!str || !m) { skippedText++; continue; }
        const cs = getComputedStyle(el), k = 25.4 / 96;
        const x = parseFloat(el.getAttribute('x')) || 0, y = parseFloat(el.getAttribute('y')) || 0;
        const size = parseFloat(cs.fontSize) * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) * k;
        texts.push({
          x: (m.a * x + m.c * y + m.e) * k, y: (m.b * x + m.d * y + m.f) * k, size, str,
          rot: Math.atan2(m.b, m.a) / DEG, anchor: cs.textAnchor === 'middle' ? 'middle' : null, op: opFromStyle(cs) || 'grabado',
        });
      }
      for (const el of svgNode.querySelectorAll('path, rect, circle, ellipse, polygon, polyline, line')) {
        if (el.closest('defs, clipPath, mask, symbol, marker, pattern')) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const op = opFromStyle(cs);
        if (!op) continue; // relleno blanco: fondo
        const m = el.getCTM();
        if (!m) continue;
        for (const pl of svgShapePolys(el, m, 25.4 / 96, 0.05)) polys.push({ ...pl, op }); // px CSS → mm
      }
    } finally { host.remove(); }
    if (!polys.length && !texts.length) throw new Error('no se encontraron figuras');
    return vectorAsset(joinOpenPolys(polys), name, { texts, ...(skippedText ? { warning: `${skippedText} texto(s) vacíos no se importaron` } : {}) });
  }
  // Algunos programas (CorelDRAW, ciertos DXF) dibujan cada lado de una pieza como una línea suelta.
  // Aquí se unen las líneas que se tocan punta con punta; si la cadena vuelve al inicio, queda una pieza cerrada.
  function joinOpenPolys(polys, tol = 0.05) {
    const open = [], out = [];
    for (const p of polys) (p.closed || p.pts.length < 2 ? out : open).push(p);
    if (!open.length) return polys;
    const key = ([x, y]) => Math.round(x / tol) + ',' + Math.round(y / tol);
    const ends = new Map(), add = (k, v) => { if (!ends.has(k)) ends.set(k, []); ends.get(k).push(v); };
    open.forEach((p, i) => { add(key(p.pts[0]), { i, e: 0 }); add(key(p.pts[p.pts.length - 1]), { i, e: 1 }); });
    const used = new Array(open.length).fill(false);
    const next = (pt, op) => (ends.get(key(pt)) || []).find(v => !used[v.i] && open[v.i].op === op);
    for (let i = 0; i < open.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      const op = open[i].op;
      let chain = open[i].pts.map(q => [q[0], q[1]]);
      for (let g = 0; g < 100000; g++) {
        const nx = next(chain[chain.length - 1], op);
        if (!nx) break;
        used[nx.i] = true;
        const pts = nx.e === 0 ? open[nx.i].pts : [...open[nx.i].pts].reverse();
        chain.push(...pts.slice(1).map(q => [q[0], q[1]]));
      }
      for (let g = 0; g < 100000; g++) {
        const nx = next(chain[0], op);
        if (!nx) break;
        used[nx.i] = true;
        const pts = nx.e === 1 ? open[nx.i].pts : [...open[nx.i].pts].reverse();
        chain = [...pts.slice(0, -1).map(q => [q[0], q[1]]), ...chain];
      }
      const a = chain[0], b = chain[chain.length - 1];
      const closed = chain.length >= 4 && Math.hypot(a[0] - b[0], a[1] - b[1]) <= 2 * tol;
      if (closed) chain.pop();
      out.push({ ...open[i], closed: closed || !!open[i].closed, pts: chain });
    }
    return out;
  }

  // DXF: líneas, polilíneas (con arcos), círculos, arcos, elipses y splines. Unidades según $INSUNITS.
  function importDxf(text, name) {
    const lines = text.split(/\r?\n/);
    const pairs = [];
    for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i].trim(), 10), lines[i + 1].trim()]);
    let unit = 1;
    const UNITS = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 };
    const iu = pairs.findIndex(([c, v]) => c === 9 && v === '$INSUNITS');
    if (iu >= 0 && pairs[iu + 1] && UNITS[pairs[iu + 1][1]]) unit = UNITS[pairs[iu + 1][1]];
    const start = pairs.findIndex(([c, v], i) => c === 2 && v === 'ENTITIES' && pairs[i - 1] && pairs[i - 1][1] === 'SECTION');
    if (start < 0) throw new Error('no tiene sección ENTITIES');
    const ents = [];
    let cur = null;
    for (let i = start + 1; i < pairs.length; i++) {
      const [c, v] = pairs[i];
      if (c === 0) {
        if (v === 'ENDSEC') break;
        cur = { type: v, codes: [] };
        ents.push(cur);
      } else if (cur) cur.codes.push([c, v]);
    }
    const get = (e, c, d = 0) => { const f = e.codes.find(x => x[0] === c); return f ? parseFloat(f[1]) : d; };
    const layerOp = e => { const l = (e.codes.find(x => x[0] === 8) || [0, ''])[1]; const col = get(e, 62, 0); return OP_BY_NAME(l) || (col === 5 ? 'marcado' : 'corte'); };
    const segs = [], polys = [];
    let skipped = 0;
    const bulgePts = (p1, p2, b) => {
      if (!b) return [];
      const th = 4 * Math.atan(b), dx = p2[0] - p1[0], dy = p2[1] - p1[1], c = Math.hypot(dx, dy);
      if (!c) return [];
      const r = c / (2 * Math.sin(th / 2)), d = r * Math.cos(th / 2);
      const cx = (p1[0] + p2[0]) / 2 - dy / c * d, cy = (p1[1] + p2[1]) / 2 + dx / c * d;
      const a1 = Math.atan2(p1[1] - cy, p1[0] - cx), n = Math.max(4, Math.ceil(Math.abs(th) / (Math.PI / 36)));
      return Array.from({ length: n - 1 }, (_, i) => [cx + Math.abs(r) * Math.cos(a1 + th * (i + 1) / n), cy + Math.abs(r) * Math.sin(a1 + th * (i + 1) / n)]);
    };
    const polyFrom = (verts, closed, op) => {
      const pts = [];
      verts.forEach((v, i) => {
        pts.push([v.x, v.y]);
        const nx = verts[i + 1] || (closed ? verts[0] : null);
        if (nx) pts.push(...bulgePts([v.x, v.y], [nx.x, nx.y], v.b));
      });
      if (pts.length >= 2) polys.push({ closed, op, pts });
    };
    const arc = (cx, cy, r, a0, a1) => {
      if (a1 <= a0) a1 += 360;
      const n = Math.max(6, Math.ceil((a1 - a0) / 5));
      return Array.from({ length: n + 1 }, (_, i) => { const a = (a0 + (a1 - a0) * i / n) * DEG; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
    };
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i], op = layerOp(e);
      if (e.type === 'LINE') segs.push({ op, pts: [[get(e, 10), get(e, 20)], [get(e, 11), get(e, 21)]] });
      else if (e.type === 'LWPOLYLINE') {
        const verts = [];
        for (const [c, v] of e.codes) {
          if (c === 10) verts.push({ x: +v, y: 0, b: 0 });
          else if (c === 20 && verts.length) verts[verts.length - 1].y = +v;
          else if (c === 42 && verts.length) verts[verts.length - 1].b = +v;
        }
        polyFrom(verts, (get(e, 70) & 1) === 1, op);
      } else if (e.type === 'POLYLINE') {
        const verts = [];
        let j = i + 1;
        for (; j < ents.length && ents[j].type === 'VERTEX'; j++) verts.push({ x: get(ents[j], 10), y: get(ents[j], 20), b: get(ents[j], 42) });
        polyFrom(verts, (get(e, 70) & 1) === 1, op);
        i = j; // salta SEQEND
      } else if (e.type === 'CIRCLE') {
        const pts = arc(get(e, 10), get(e, 20), get(e, 40), 0, 360); pts.pop();
        polys.push({ closed: true, op, pts });
      } else if (e.type === 'ARC') segs.push({ op, pts: arc(get(e, 10), get(e, 20), get(e, 40), get(e, 50), get(e, 51)) });
      else if (e.type === 'ELLIPSE') {
        const cx = get(e, 10), cy = get(e, 20), mx = get(e, 11), my = get(e, 21), ratio = get(e, 40, 1);
        let t0 = get(e, 41, 0), t1 = get(e, 42, 2 * Math.PI);
        if (t1 <= t0) t1 += 2 * Math.PI;
        const R = Math.hypot(mx, my), rot = Math.atan2(my, mx), n = Math.max(12, Math.ceil((t1 - t0) / (Math.PI / 36)));
        const pts = Array.from({ length: n + 1 }, (_, k) => { const t = t0 + (t1 - t0) * k / n, px = R * Math.cos(t), py = R * ratio * Math.sin(t); return [cx + px * Math.cos(rot) - py * Math.sin(rot), cy + px * Math.sin(rot) + py * Math.cos(rot)]; });
        if (Math.abs(t1 - t0 - 2 * Math.PI) < 1e-6) { pts.pop(); polys.push({ closed: true, op, pts }); } else segs.push({ op, pts });
      } else if (e.type === 'SPLINE') {
        const pts = [], fit = e.codes.some(([c]) => c === 11);
        for (const [c, v] of e.codes) {
          if (c === (fit ? 11 : 10)) pts.push([+v, 0]);
          else if (c === (fit ? 21 : 20) && pts.length) pts[pts.length - 1][1] = +v;
        }
        if (pts.length >= 2) ((get(e, 70) & 1) ? polys.push({ closed: true, op, pts }) : segs.push({ op, pts }));
      } else if (!['VERTEX', 'SEQEND', 'POINT'].includes(e.type)) skipped++;
    }
    // Une líneas y arcos sueltos que se tocan en cadenas (y las cierra si vuelven al inicio)
    const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01; // tolerancia en unidades del DXF
    const pool = segs.slice();
    while (pool.length) {
      const chain = pool.shift();
      let pts = chain.pts.slice(), grew = true;
      while (grew) {
        grew = false;
        for (let k = 0; k < pool.length; k++) {
          const q = pool[k].pts;
          if (pool[k].op !== chain.op) continue;
          const end = pts[pts.length - 1], st = pts[0];
          if (near(end, q[0])) pts = pts.concat(q.slice(1));
          else if (near(end, q[q.length - 1])) pts = pts.concat(q.slice(0, -1).reverse());
          else if (near(st, q[q.length - 1])) pts = q.slice(0, -1).concat(pts);
          else if (near(st, q[0])) pts = q.slice(1).reverse().concat(pts);
          else continue;
          pool.splice(k, 1); grew = true; break;
        }
      }
      const closed = pts.length > 2 && near(pts[0], pts[pts.length - 1]);
      polys.push({ closed, op: chain.op, pts: closed ? pts.slice(0, -1) : pts });
    }
    // DXF tiene la Y hacia arriba; el lienzo hacia abajo
    const mm = polys.map(pl => ({ ...pl, pts: pl.pts.map(([x, y]) => [x * unit, -y * unit]) }));
    return vectorAsset(joinOpenPolys(mm), name, skipped ? { warning: `${skipped} elemento(s) no compatibles (textos, bloques o rellenos) no se importaron` } : {});
  }

  // Agrupa trazos en piezas: cada contorno exterior con los agujeros que tiene adentro
  function splitPieces(polys) {
    const box = pl => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of pl.pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } return { x0, y0, x1, y1 }; };
    const inside = ([x, y], pts) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
    const items = polys.map((pl, i) => ({ pl, i, b: box(pl), parent: -1 }));
    const closed = items.filter(it => it.pl.closed);
    for (const it of items) {
      let best = null;
      for (const o of closed) {
        if (o === it || o.b.x0 > it.b.x0 || o.b.y0 > it.b.y0 || o.b.x1 < it.b.x1 || o.b.y1 < it.b.y1) continue;
        if (!inside(it.pl.pts[0], o.pl.pts)) continue;
        const area = (o.b.x1 - o.b.x0) * (o.b.y1 - o.b.y0);
        if (!best || area < best.area) best = { o, area };
      }
      it.parent = best ? best.o.i : -1;
    }
    // Sube hasta el contorno exterior (profundidad par = exterior)
    const depth = it => { let d = 0, p = it.parent; while (p >= 0 && d < 50) { d++; p = items[p].parent; } return d; };
    const rootOf = it => { let r = it; while (r.parent >= 0 && depth(r) % 2 === 1) r = items[r.parent]; return r; };
    const groups = new Map();
    for (const it of items) { const r = rootOf(it); if (!groups.has(r.i)) groups.set(r.i, []); groups.get(r.i).push(it.pl); }
    return [...groups.values()].slice(0, 300);
  }

  // Convierte un archivo importado en varios objetos (uno por pieza) en la misma posición
  /* ----- Desagrupar cajas, canastas, conos y bandejas en piezas independientes ----- */
  const SEPARABLE = new Set(['box', 'basket', 'taper', 'cone', 'planter']);
  const polyBox = pts => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; };
  const polyArea = pts => { const b = polyBox(pts); return (b[2] - b[0]) * (b[3] - b[1]); };
  const inPoly = ([x, y], pts) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };

  // Crea un objeto "importado" (editable, movible) con estos trazos y textos, ya en su posición actual
  function importObject(name, polys, texts) {
    const asset = vectorAsset(polys.map(pl => ({ closed: pl.closed, op: pl.op, pts: pl.pts })), name, { texts });
    const id = 'a' + uid();
    doc.assets[id] = asset;
    const ops = new Set([...polys.map(pl => pl.op), ...texts.map(t => t.op)].filter(Boolean));
    return { id: uid(), type: 'import', name, op: ops.size === 1 ? [...ops][0] : 'archivo',
      p: { asset: id, x: fmt(asset.ox / unitMM), y: fmt(asset.oy / unitMM), w: fmt(asset.realW / unitMM, 3), h: fmt(asset.realH / unitMM, 3), prop: 'si', rot: '0' } };
  }
  function imageObject(name, g) {
    const c = imageCorners(g).reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
    const id = 'a' + uid();
    doc.assets[id] = { kind: 'image', name, w: Math.max(1, Math.round(g.w * 100)), h: Math.max(1, Math.round(g.h * 100)), href: g.href, realW: g.w };
    return { id: uid(), type: 'import', name, op: 'grabado',
      p: { asset: id, x: fmt((c[0] - g.w / 2) / unitMM), y: fmt((c[1] - g.h / 2) / unitMM), w: fmt(g.w / unitMM, 3), h: fmt(g.h / unitMM, 3), prop: 'si', rot: fmt(g.rot || 0, 3) } };
  }

  // Reparte lo que dibuja un objeto en piezas: cada contorno con sus agujeros, sus líneas de bisagra y su grabado
  function separateShape(s) {
    if (!evalCache.has(s.id)) { msg('Esta caja está dentro de un grupo: primero desagrupa el grupo.'); return null; }
    const closed = [], open = [], engr = [];
    for (const it of evalCache.get(s.id).items) {
      if (it.op === 'grabado') { engr.push(it); continue; }
      for (const pl of it.polys) (pl.closed ? closed : open).push({ ...pl, op: it.op });
      for (const t of it.texts) engr.push({ op: it.op, polys: [], texts: [t], images: [] });
    }
    const groups = closed.length ? splitPieces(closed) : [];
    if (groups.length < 2 && !(groups.length && (engr.length || open.length))) { msg('Esta pieza no se puede separar en más partes.'); return null; }
    const info = groups.map(g => ({ polys: [...g], texts: [], images: [], outer: g.reduce((a, b) => polyArea(b.pts) > polyArea(a.pts) ? b : a) }));
    const holder = pt => { let best = null, ba = Infinity; for (const inf of info) { const a = polyArea(inf.outer.pts); if (a < ba && inPoly(pt, inf.outer.pts)) { best = inf; ba = a; } } return best; };
    const lose = { polys: [], texts: [], images: [] };
    for (const pl of open) (holder(pl.pts[0]) || lose).polys.push(pl);
    for (const it of engr) {
      for (const pl of it.polys) (holder(pl.pts[0]) || lose).polys.push({ ...pl, op: it.op });
      for (const t of it.texts) { const c = textCorners(t).reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]); (holder(c) || lose).texts.push({ ...t, op: it.op }); }
      for (const g of it.images || []) { const c = imageCorners(g).reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]); (holder(c) || lose).images.push(g); }
    }
    const created = [];
    let n = 0;
    // Modelo de la caja: de ahí salen el nombre (Frente, Atrás, Lado izquierdo…) y la posición 3D de cada pieza
    const mdl = modelOf(s, false), placed0 = mdl && mdl.layout ? boxPlacement(s, mdl) : null;
    const nameAt = outer => {
      if (outer.name) return outer.name;
      if (!placed0) return '';
      const bb = ptsBoxAll([outer]), c = [(bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2];
      let best = '', ba = Infinity;
      for (const [q, [px, py]] of placed0) { const ol = q.pts.map(([u, v]) => [u + px, v + py]); const a = polyArea(ol); if (q.name && a < ba && inPoly(c, ol)) { best = q.name; ba = a; } }
      return best;
    };
    const pname = info.map(inf => nameAt(inf.outer));
    for (const [i, inf] of info.entries()) {
      created.push(importObject(pname[i] ? `${s.name} · ${pname[i]}` : `${s.name} ${++n}`, inf.polys, inf.texts));
    }
    for (const inf of info) for (const g of inf.images || []) created.push(imageObject(`${s.name} · logo`, g));
    if (lose.polys.length || lose.texts.length) created.push(importObject(`${s.name} · grabado`, lose.polys, lose.texts));
    for (const g of lose.images) created.push(imageObject(`${s.name} · logo`, g));
    // Se guarda la caja original para poder volver a ella (con todos sus parámetros)
    const gid = 'o' + uid();
    doc.origins = doc.origins || {};
    // Cómo se arma cada pieza en 3D (posición y orientación), para poder verlas armadas aunque ya estén sueltas
    if (mdl) {
      info.forEach((inf, i) => {
        const q = pname[i] && [...(mdl.layout || []).flat().filter(Boolean), ...mdl.panels, ...(mdl.dividers || [])].find(x => x.name === pname[i]), ax = q && axesOf(mdl, q);
        if (ax) created[i].asm = { name: pname[i], ax: JSON.parse(JSON.stringify(ax)) };
      });
    }
    doc.origins[gid] = { shape: JSON.parse(JSON.stringify(s)), asm: mdl ? { name: s.name, t: mdl.t, W: mdl.W, H: mdl.H, D: mdl.D, wall: !!mdl.wall } : null };
    created.forEach(c => { c.from = { gid, name: s.name }; });
    if (v3.open && v3.id === s.id && mdl) { v3.id = null; v3.gid = gid; } // la vista 3D abierta sigue con las piezas sueltas
    const list = listOf(s.id), at = list.indexOf(s);
    list.splice(at, 1, ...created);
    return created;
  }
  // Vuelve a la caja con parámetros: quita las piezas sueltas y repone el objeto original
  // Cambia los dedos (u otras uniones) de una caja desagrupada: se regeneran sus piezas en el mismo lugar
  const ORIGIN_FINGER_KEYS = {
    box: ['t', 'kerf', 'cubierta', 'grosorCub', 'margenCub', 'cubiertaCaras', 'cubiertaLargas', 'uniones', 'dedoModo', 'dedo', 'nAncho', 'nProf', 'nAlto'],
    taper: ['t', 'kerf', 'cubierta', 'grosorCub', 'margenCub', 'cubiertaCaras', 'cubiertaLargas', 'uniones', 'cFI', 'cFD', 'cAI', 'cAD', 'baseDedos', 'dedoModo', 'dedo', 'nEsq', 'nBaseT', 'nAnillos', 'bandaAnillo'],
  };
  function regenOrigin(gid, key, value) {
    const og = doc.origins && doc.origins[gid], snap = og && (og.shape || og);
    const pieces = allShapes().filter(x => x.from && x.from.gid === gid);
    if (!snap || !pieces.length) return;
    snap.p[key] = value;
    if (snap.type === 'box' && key === 'dedoModo' && value === 'cantidad') fingerDefaults(snap);
    if (snap.type === 'taper' && key === 'dedoModo' && value === 'cantidad') {
      snap.p.dedoModo = 'ancho';
      const m = taperModel(snap, true);
      snap.p.dedoModo = 'cantidad';
      if (m) { snap.p.nEsq = String((m.taper.nSeg + 1) / 2); snap.p.nBaseT = String(Math.max(1, Math.round((Math.min(m.taper.nbW, m.taper.nbD) - 1) / 2))); }
    }
    const list = listOf(pieces[0].id), at = Math.min(...pieces.map(x => list.indexOf(x)).filter(i => i >= 0));
    for (const x of pieces) { const l = listOf(x.id), i = l.indexOf(x); if (i >= 0) l.splice(i, 1); }
    const orig = JSON.parse(JSON.stringify(snap));
    list.splice(Math.max(0, Math.min(at, list.length)), 0, orig);
    delete doc.origins[gid];
    separateMany([orig]);
    const first = allShapes().find(x => x.from && sel.has(x.id));
    if (first) { sel = new Set([first.id]); fullRender(); }
    msg('Dedos cambiados: las piezas sueltas se regeneraron con la nueva unión (Deshacer vuelve atrás).');
  }
  function originFingerEditor(gid) {
    const og = doc.origins && doc.origins[gid], snap = og && (og.shape || og), keys = snap && ORIGIN_FINGER_KEYS[snap.type];
    if (!keys) return null;
    const hidden = k => snap.type === 'box' ? boxFieldHidden(snap, k) : taperFieldHidden(snap, k);
    const rows = [];
    for (const [key, label, kind] of TYPES[snap.type].props) {
      if (!keys.includes(key) || hidden(key)) continue;
      if (kind && typeof kind === 'object') rows.push(propRow(label, selectEl(kind, snap.p[key] || Object.keys(kind)[0], label, v => regenOrigin(gid, key, v))));
      else {
        const inp = h('input', { value: snap.p[key] == null ? '' : String(snap.p[key]), 'aria-label': label });
        inp.addEventListener('change', () => regenOrigin(gid, key, inp.value));
        rows.push(propRow(label, inp));
      }
    }
    return h('div', { class: 'origin-fingers' }, h('div', { class: 'insp-sub' }, 'Madera y dedos (finger joint) de la caja original'),
      h('p', { class: 'tip' }, '«Grosor material» es el grosor real de tu madera: la profundidad de los dedos y ranuras sale de ahí. Al cambiar algo se vuelven a crear las piezas sueltas en su mismo lugar; se pierden los cambios que les hayas hecho una por una.'), ...rows);
  }

  function restoreOrigin(gid) {
    const og = doc.origins && doc.origins[gid], snap = og && (og.shape || og);
    const pieces = allShapes().filter(x => x.from && x.from.gid === gid);
    if (!snap || !pieces.length) { msg('No se encontró la caja original de estas piezas.'); return; }
    if (!confirm(`Volver a "${snap.name}" con parámetros reemplaza sus ${pieces.length} piezas sueltas. Se pierden los cambios que les hayas hecho a las piezas (posición, tamaño, borrados…). Puedes volver con Deshacer. ¿Continuar?`)) return;
    const list = listOf(pieces[0].id), at = Math.min(...pieces.map(x => list.indexOf(x)).filter(i => i >= 0));
    for (const x of pieces) { const l = listOf(x.id), i = l.indexOf(x); if (i >= 0) l.splice(i, 1); }
    const orig = JSON.parse(JSON.stringify(snap));
    list.splice(Math.max(0, Math.min(at, list.length)), 0, orig);
    sel = new Set([orig.id]);
    checkpoint(); fullRender();
    msg(`Listo: "${orig.name}" vuelve a tener sus parámetros (dedos, anillos, medidas…).`);
  }

  // Ejes 3D de una pieza del modelo (algunas piezas usan "place" en vez de ejes propios)
  function axesOf(m, q) {
    if (q.axes) return { eu: q.axes.eu, ev: q.axes.ev, ew: q.axes.ew, o: q.axes.o, out: q.axes.out || [0, 0, 0] };
    const P = PLACE[q.place];
    return P ? { eu: P.eu, ev: P.ev, ew: P.ew, o: placeOrigin(m, q), out: P.out } : null;
  }

  // Separa cajas, canastas, conos, bandejas y archivos importados en piezas independientes
  function separateMany(shapes) {
    evaluateParams(); evaluateAll();
    const all = [];
    for (const s of shapes) {
      const c = s.type === 'import' ? splitImport(s, false) : SEPARABLE.has(s.type) ? separateShape(s) : null;
      if (c) all.push(...c);
    }
    if (!all.length) { msg('No hay piezas para separar.'); return; }
    sel = new Set(all.map(c => c.id));
    checkpoint(); fullRender();
    msg(`Separado en ${all.length} piezas independientes. Ya no cambian con los parámetros; Deshacer las vuelve a juntar.`);
  }

  // Separa uno o varios objetos importados; cada pieza queda como objeto independiente en su mismo lugar.
  function explodeImport(s, eachStroke = false) {
    const created = splitImport(s, eachStroke);
    if (!created) return;
    sel = new Set(created.map(c => c.id));
    checkpoint(); fullRender();
    msg(`Separado en ${created.length} piezas: ahora puedes mover, borrar o cambiar cada una.`);
  }
  function explodeMany(shapes) {
    const all = [];
    for (const s of shapes) { const c = splitImport(s, false); if (c) all.push(...c); }
    if (!all.length) { msg('No hay piezas para separar.'); return; }
    sel = new Set(all.map(c => c.id));
    checkpoint(); fullRender();
    msg(`Separado en ${all.length} piezas independientes.`);
  }
  function splitImport(s, eachStroke = false) {
    const a = doc.assets[s.p.asset];
    if (!a || a.kind !== 'vector') return null;
    const x = len(s, 'x'), y = len(s, 'y'), w = Math.abs(len(s, 'w'));
    const sy = (s.p.prop === 'no' ? Math.abs(len(s, 'h')) : w * a.h / a.w) / (a.h / a.w);
    // Si el objeto está rotado, la rotación se aplica a cada pieza (quedan en el mismo lugar, con rotación 0)
    const rot = num(s, 'rot', 0) || 0;
    const rm = rot ? mR(rot, x + w / 2, y + a.h * sy / 2) : null;
    const place = ([u, v]) => { const p = [x + u * w, y + v * sy]; return rm ? apply(rm, p) : p; };
    const list = listOf(s.id), at = list.indexOf(s);
    const groups = eachStroke ? a.polys.map(pl => [pl]) : splitPieces(a.polys);
    if (groups.length < 2 && !(a.texts || []).length) return null;
    const created = groups.map((group, k) => {
      const polys = group.map(pl => ({ ...pl, pts: pl.pts.map(place) }));
      const asset = vectorAsset(polys, `${a.name} · pieza ${k + 1}`);
      const id = 'a' + uid();
      doc.assets[id] = asset;
      const all = polys.flatMap(pl => pl.pts);
      const px = Math.min(...all.map(p => p[0])), py = Math.min(...all.map(p => p[1]));
      return { id: uid(), type: 'import', name: `${s.name} ${k + 1}`, op: s.op, p: { asset: id, x: fmt(px / unitMM), y: fmt(py / unitMM), w: fmt(asset.realW / unitMM, 3), h: fmt(asset.realH / unitMM, 3), prop: 'si', rot: '0' } };
    });
    if ((a.texts || []).length) {
      // Los textos pasan juntos a un objeto propio
      const texts = a.texts.map(t => { const [tx, ty] = place([t.x, t.y]); return { ...t, x: tx, y: ty, size: t.size * w, rot: (t.rot || 0) + rot }; });
      const asset = vectorAsset([], `${a.name} · textos`, { texts });
      const id = 'a' + uid();
      doc.assets[id] = asset;
      const corners = texts.flatMap(textCorners);
      const px = Math.min(...corners.map(p => p[0])), py = Math.min(...corners.map(p => p[1]));
      created.push({ id: uid(), type: 'import', name: `${s.name} textos`, op: s.op, p: { asset: id, x: fmt(px / unitMM), y: fmt(py / unitMM), w: fmt(asset.realW / unitMM, 3), h: fmt(asset.realH / unitMM, 3), prop: 'si', rot: '0' } });
    }
    list.splice(at, 1, ...created);
    return created;
  }

  /* ================= Plantillas ================= */
  function boxTemplate(uniones = 'dedos', units = 'mm', sheet, tapa = 'si', cajon = 'no') {
    const d = newDoc(units);
    if (sheet) d.sheet = { ...sheet };
    d.name = cajon === 'si' ? 'Caja con cajón' : tapa === 'deslizante' ? 'Caja con tapa deslizante' : tapa === 'bisagra' ? 'Caja con tapa de lengüeta' : tapa === 'pivote' ? 'Caja con bisagra de espigas' : tapa === 'pivoteLengua' ? 'Caja con lengüeta al frente y bisagra de espigas' : tapa === 'vivo' ? 'Caja de una plancha con bisagra viva' : tapa === 'libro' ? 'Caja libro (una plancha con bisagra viva)' : uniones === 'dedos' ? 'Caja con dedos' : 'Caja para pegar';
    const values = units === 'in'
      ? [['ancho', '4'], ['profundo', '3'], ['alto', '2.5'], ['grosor', '0.125'], ['dedo', '0.4'], ['kerf', '0.004'], ['sep', '0.2']]
      : [['ancho', '100'], ['profundo', '80'], ['alto', '60'], ['grosor', '3'], ['dedo', '10'], ['kerf', '0.1'], ['sep', '5']];
    d.params = values.map(([name, expr]) => ({ name, expr: cajon === 'si' && name === 'alto' ? (units === 'in' ? '4' : '100') : expr }));
    if (cajon === 'si') d.name = 'Mueble con cajones';
    d.shapes = [{
      id: uid(), type: 'box', name: 'Caja', op: 'corte',
      p: { uniones, cajon, nCaj: cajon === 'si' ? '2' : '1', tapa, medidas: 'exteriores', x: '0', y: '0', ancho: 'ancho', profundo: 'profundo', alto: 'alto',
        t: 'grosor', dedo: 'dedo', kerf: 'kerf', sep: 'sep', rot: '0', rep: 'no' },
    }];
    return d;
  }

  // Valor inicial en la unidad del documento (pulgadas redondeadas a 1/16")
  const tv = (mm, units) => units === 'in' ? fmt(Math.round(mm / 25.4 * 16) / 16) : fmt(mm);
  const node = (type, name, op, p, children) => ({ id: uid(), type, name, op, p, ...(children ? { children } : {}) });

  function trayTemplate(units, sheet) {
    const d = newDoc(units);
    if (sheet) d.sheet = { ...sheet };
    d.name = 'Bandeja TypeTray';
    d.params = [['ancho', tv(240, units)], ['alto_bandeja', tv(150, units)], ['fondo', tv(35, units)], ['grosor', units === 'in' ? '0.125' : '3'],
      ['dedo', tv(10, units)], ['kerf', units === 'in' ? '0.004' : '0.1'], ['sep', tv(5, units)], ['columnas', '4'], ['filas', '3']].map(([name, expr]) => ({ name, expr }));
    d.shapes = [node('box', 'Bandeja', 'corte', {
      pared: 'si', colgar: 'si', uniones: 'dedos', cajon: 'no', tapa: 'no', medidas: 'exteriores', x: '0', y: '0',
      ancho: 'ancho', profundo: 'alto_bandeja', alto: 'fondo', t: 'grosor', dedo: 'dedo', kerf: 'kerf', sep: 'sep',
      divX: 'columnas', divZ: 'filas', rot: '0', rep: 'no',
    })];
    return d;
  }

  function taperTemplate(units, sheet) {
    const d = newDoc(units);
    if (sheet) d.sheet = { ...sheet };
    d.name = 'Caja cónica';
    d.params = [['ancho', tv(100, units)], ['largo', tv(80, units)], ['ancho_arriba', tv(140, units)], ['largo_arriba', tv(120, units)], ['alto', tv(80, units)],
      ['grosor', units === 'in' ? '0.125' : '3'], ['dedo', tv(10, units)], ['kerf', units === 'in' ? '0.004' : '0.1'], ['sep', tv(5, units)]].map(([name, expr]) => ({ name, expr }));
    d.shapes = [node('taper', 'Caja cónica', 'corte', {
      ancho: 'ancho', prof: 'largo', anchoArr: 'ancho_arriba', largoArr: 'largo_arriba', alto: 'alto', t: 'grosor', uniones: 'dedos', dedoModo: 'ancho', dedo: 'dedo',
      nAnillos: '0', tapa: 'no', kerf: 'kerf', sep: 'sep', x: '0', y: '0', rot: '0', rep: 'no',
    })];
    return d;
  }

  function coneTemplate(units, sheet) {
    const d = newDoc(units);
    if (sheet) d.sheet = { ...sheet };
    d.name = 'Cono con bisagra viva';
    d.params = [['diam_abajo', tv(60, units)], ['diam_arriba', tv(100, units)], ['alto', tv(110, units)], ['grosor', units === 'in' ? '0.125' : '3'],
      ['kerf', units === 'in' ? '0.004' : '0.1'], ['sep', tv(5, units)]].map(([name, expr]) => ({ name, expr }));
    d.shapes = [node('cone', 'Cono', 'corte', {
      d: 'diam_abajo', dArr: 'diam_arriba', alto: 'alto', t: 'grosor', largo: tv(20, units), puente: tv(3, units), paso: units === 'in' ? '0.08' : '2',
      cierre: 'si', baseDisco: 'si', kerf: 'kerf', sep: 'sep', x: '0', y: '0', rot: '0', rep: 'no',
    })];
    return d;
  }

  // Maceta / arreglo floral con bisagra viva: redonda o media redonda, cierre de rompecabezas, base reforzada
  function planterTemplate(half) {
    return (units, sheet) => {
      const d = newDoc(units);
      if (sheet) d.sheet = { ...sheet };
      d.name = half ? 'Maceta media redonda (arreglo floral)' : 'Maceta redonda (arreglo floral)';
      d.params = [['diametro', tv(half ? 160 : 130, units)], ['alto', tv(110, units)], ['grosor', units === 'in' ? '0.118' : '3'], ['dedo', tv(10, units)],
        ['kerf', units === 'in' ? '0.004' : '0.1'], ['sep', tv(5, units)]].map(([name, expr]) => ({ name, expr }));
      d.shapes = [node('planter', half ? 'Maceta media redonda' : 'Maceta redonda', 'corte', {
        forma: half ? 'media' : 'redonda', d: 'diametro', alto: 'alto', t: 'grosor', cierre: 'rompecabezas', dedo: 'dedo', nTab: '8', refuerzo: 'si', nAros: '1',
        largo: tv(20, units), puente: tv(3, units), paso: units === 'in' ? '0.08' : '2', kerf: 'kerf', sep: 'sep', x: '0', y: '0', rot: '0', rep: 'no',
      })];
      return d;
    };
  }

  function basketTemplate(units, sheet) {
    const d = newDoc(units);
    if (sheet) d.sheet = { ...sheet };
    d.name = 'Canasta';
    d.params = [['ancho', tv(150, units)], ['alto', tv(110, units)], ['largo', tv(220, units)], ['grosor', units === 'in' ? '0.125' : '3'],
      ['kerf', units === 'in' ? '0.004' : '0.1'], ['sep', tv(5, units)]].map(([name, expr]) => ({ name, expr }));
    d.shapes = [node('basket', 'Canasta', 'corte', {
      ancho: 'ancho', alto: 'alto', profundo: 'largo', t: 'grosor', nTab: '7', sepTab: tv(4, units), asa: 'si', asaTexto: "HAPPY MOTHER'S DAY",
      frente: 'si', kerf: 'kerf', sep: 'sep', x: '0', y: '0', rot: '0', rep: 'no',
    })];
    return d;
  }

  function keychainTemplate(units, sheet) {
    const d = newDoc(units);
    if (sheet) d.sheet = { ...sheet };
    d.name = 'Llavero';
    d.params = [['largo', tv(60, units)], ['alto', tv(25, units)], ['radio', tv(6, units)], ['agujero', tv(5, units)],
      ['margen', tv(6, units)], ['texto_tam', tv(9, units)]].map(([name, expr]) => ({ name, expr }));
    d.shapes = [
      node('group', 'Llavero', 'corte', { mode: 'restar', x: '0', y: '0', rot: '0', rep: 'no' }, [
        node('rect', 'Contorno', 'corte', { x: '0', y: '0', w: 'largo', h: 'alto', r: 'radio', rot: '0' }),
        node('circle', 'Agujero', 'corte', { x: 'margen', y: 'alto / 2', d: 'agujero', rot: '0' }),
      ]),
      node('text', 'Nombre', 'grabado', { texto: 'Evergreen', x: 'margen * 2', y: 'alto / 2 + texto_tam * 0.35', tam: 'texto_tam', rot: '0' }),
    ];
    return d;
  }

  function coasterTemplate(units, sheet) {
    const d = newDoc(units);
    if (sheet) d.sheet = { ...sheet };
    d.name = 'Posavasos';
    d.params = [['diametro', tv(95, units)], ['borde', tv(6, units)], ['sep', tv(5, units)], ['columnas', '3'], ['filas', '2']]
      .map(([name, expr]) => ({ name, expr }));
    const c = 'diametro / 2';
    d.shapes = [
      node('group', 'Posavasos', 'corte', { mode: 'grupo', x: '0', y: '0', rot: '0', rep: 'cuadricula', repN: 'columnas', repM: 'filas', repDx: 'diametro + sep', repDy: 'diametro + sep' }, [
        node('circle', 'Círculo', 'corte', { x: c, y: c, d: 'diametro', rot: '0' }),
        node('circle', 'Aro marcado', 'marcado', { x: c, y: c, d: 'diametro - 2 * borde', rot: '0' }),
        node('text', 'Texto', 'grabado', { texto: 'Evergreen', x: 'diametro * 0.2', y: 'diametro / 2 + diametro * 0.04', tam: 'diametro * 0.12', rot: '0' }),
      ]),
    ];
    return d;
  }

  function hingeTemplate(units, sheet) {
    const d = newDoc(units);
    if (sheet) d.sheet = { ...sheet };
    d.name = 'Muestra de bisagra';
    d.params = [['ancho', tv(120, units)], ['alto', tv(60, units)], ['zona', tv(50, units)], ['largo', tv(20, units)],
      ['puente', tv(3, units)], ['paso', units === 'in' ? '0.08' : '2']].map(([name, expr]) => ({ name, expr }));
    d.shapes = [
      node('rect', 'Pieza', 'corte', { x: '0', y: '0', w: 'ancho', h: 'alto', r: '0', rot: '0' }),
      node('hinge', 'Bisagra', 'corte', { x: '(ancho - zona) / 2', y: '0', w: 'zona', h: 'alto', largo: 'largo', puente: 'puente', paso: 'paso', rot: '0' }),
    ];
    return d;
  }

  // Caja de regalo para madera de 6 mm (1/4"): 5.72 x 5.19 x 5.63 in por fuera, sin tapa
  function giftBoxQuarterTemplate(units, sheet) {
    const d = boxTemplate('dedos', units, sheet, 'no');
    const inch = units === 'in', q = mm => inch ? fmt(Math.round(mm / 25.4 * 1000) / 1000) : fmt(mm);
    d.name = 'Caja de regalo 1/4"';
    d.params = [['ancho', q(145.4)], ['profundo', q(131.9)], ['alto', q(143.1)], ['grosor', q(6.35)], ['dedo', q(15)], ['kerf', inch ? '0.004' : '0.1'], ['sep', q(5)]].map(([name, expr]) => ({ name, expr }));
    d.shapes[0].name = 'Caja de regalo';
    return d;
  }

  /* ================= Cajas de dominó (plantillas) ================= */
  // Caja sin tapa con dedos; el frente lleva el diseño grabado y los dominós se cortan aparte para pegarlos encima
  const DOMINO_PIPS = { 0: [], 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] };
  const DOMINO_DEFAULTS = { 1: [[3, 5], [6, 4], [2, 5]], 2: [[6, 3], [4, 6]], 3: [[5, 3], [6, 2], [3, 4]], 4: [[6, 4], [6, 6], [5, 3]] };
  const dominoNums = (() => { try { return JSON.parse(localStorage.getItem('evergreen-love-studio:dominos') || '{}'); } catch (e) { return {}; } })();
  function dominoTemplate(variant) {
    return (units, sheet) => {
      const d = boxTemplate('dedos', units, sheet, 'no'), K = units === 'in' ? 25.4 : 1, f = mm => fmt(mm / K, 4);
      d.name = ['', 'Caja de dominó: rayas y abanico', 'Caja de dominó: medallón', 'Caja de dominó: montañas'][variant];
      d.params = [['ancho', tv(220, units)], ['profundo', tv(120, units)], ['alto', tv(100, units)], ['grosor', units === 'in' ? '0.125' : '3'], ['dedo', tv(10, units)], ['kerf', units === 'in' ? '0.004' : '0.1'], ['sep', tv(5, units)]].map(([name, expr]) => ({ name, expr }));
      // El diseño va sobre una cubierta de otra madera (chapa que se pega por fuera del frente) y los dominós encima
      Object.assign(d.shapes[0].p, { cubierta: 'si', cubiertaCaras: 'paredes', grosorCub: 'grosor' });
      const old = doc; doc = d;
      try {
        evaluateParams();
        const box = d.shapes[0], m = modelOf(box, false), placed = boxPlacement(box, m);
        const fps = []; let maxX = 0, minY = Infinity;
        const sides = [];
        for (const [q, [px, py]] of placed) { if (q.name === 'Cubierta Frente' || q.name === 'Cubierta Atrás') fps.push({ x: px, y: py, w: q.w, h: q.h }); if (/^(Cubierta )?Lado (izquierdo|derecho)$/.test(q.name)) sides.push({ x: px, y: py, w: q.w, h: q.h }); maxX = Math.max(maxX, px + q.w); minY = Math.min(minY, py); }
        if (!fps.length) return d;
        const mkRect = (nm, op, x, y, w, h, r, rot) => node('rect', nm, op, { x: f(x), y: f(y), w: f(w), h: f(h), r: f(r || 0), rot: String(rot || 0) });
        const mkCirc = (nm, op, x, y, dd) => node('circle', nm, op, { x: f(x), y: f(y), d: f(dd), rot: '0' });
        const TW = 24, TH = 46, grp = (nm, op, mode, kids, rot) => node('group', nm, op, { mode, x: '0', y: '0', rot: String(rot || 0) }, kids);
        const pipsOf = (cx, cy, k, a, b, op) => [[a, -TH / 4], [b, TH / 4]].flatMap(([n, oy]) => DOMINO_PIPS[n].map(([px, py]) => mkCirc('Punto', op, cx + px * 5.2 * k, cy + (oy + py * 5.2) * k, 4.4 * k)));
        // Dominó dibujado sobre el frente: contorno marcado y puntos grabados (así se ve en la vista 3D)
        const domOnFront = (nm, cx, cy, rot, a, b, k) => grp(nm, 'marcado', 'grupo', [Object.assign(mkRect('Ficha', 'marcado', cx - TW * k / 2, cy - TH * k / 2, TW * k, TH * k, 3 * k), { p: { ...mkRect('Ficha', 'marcado', cx - TW * k / 2, cy - TH * k / 2, TW * k, TH * k, 3 * k).p, relleno: 'blanco' } }), node('line', 'Línea', 'marcado', { x: f(cx - TW * k * 0.33), y: f(cy), x2: f(cx + TW * k * 0.33), y2: f(cy) }), ...pipsOf(cx, cy, k, a, b, 'grabado')], rot);
        const foot = (cx, cy, rot, k) => grp('Hueco de ficha', 'grabado', 'grupo', [mkRect('Ficha', 'grabado', cx - TW * k / 2, cy - TH * k / 2, TW * k, TH * k, 3 * k)], rot);
        // El mismo diseño va en el frente y en la cara de atrás
        const decorate = fp => {
        const cx0 = fp.x + fp.w / 2, cy0 = fp.y + fp.h / 2;
        const nums = (dominoNums[variant] && dominoNums[variant].length === DOMINO_DEFAULTS[variant].length ? dominoNums[variant] : DOMINO_DEFAULTS[variant]).map(p => [Math.max(0, Math.min(6, p[0] | 0)), Math.max(0, Math.min(6, p[1] | 0))]);
        let doms, base = [];
        if (variant === 1) {
          doms = [[cx0 - 32, cy0 + 2, -22], [cx0, cy0 - 2, 0], [cx0 + 32, cy0 + 2, 22]].map((a, i) => ({ cx: a[0], cy: a[1], rot: a[2], a: nums[i][0], b: nums[i][1], k: 0.95 }));
        } else if (variant === 2) {
          doms = [[cx0 - 17, cy0, -28], [cx0 + 17, cy0, 24]].map((a, i) => ({ cx: a[0], cy: a[1], rot: a[2], a: nums[i][0], b: nums[i][1], k: 0.85 }));
        } else {
          doms = [[cx0 - 32, cy0 + 12, -26], [cx0, cy0 + 8, 8], [cx0 + 32, cy0 + 12, 28]].map((a, i) => ({ cx: a[0], cy: a[1], rot: a[2], a: nums[i][0], b: nums[i][1], k: 0.9 }));
        }
        const feet = () => doms.map(o => foot(o.cx, o.cy, o.rot, o.k));
        if (variant === 1 || variant === 2) {
          // Tablillas grabadas, que se interrumpen donde van los dominós (y el medallón)
          const x0 = fp.x + 10, x1 = fp.x + fp.w - 10, n = 5, h = 9, gap = (fp.h - 20 - n * h) / (n - 1);
          const stripes = grp('Tablillas', 'grabado', 'grupo', Array.from({ length: n }, (_, i) => mkRect('Tablilla', 'grabado', x0, fp.y + 10 + i * (h + gap), x1 - x0, h, 1.5)));
          const cut = variant === 2 ? [mkCirc('Hueco del medallón', 'grabado', cx0, cy0, Math.min(fp.h - 8, 92))] : feet();
          base.push(grp('Tablillas del frente', 'grabado', 'restar', [stripes, ...cut]));
          if (variant === 2) {
            const R = Math.min(fp.h - 14, 84);
            base.push(grp('Medallón', 'grabado', 'restar', [mkCirc('Medallón', 'grabado', cx0, cy0, R), ...feet()]), mkCirc('Aro del medallón', 'marcado', cx0, cy0, R + 6));
          }
        } else {
          const X0 = fp.x + 6, W = fp.w - 12, Y1 = fp.y + fp.h - 8, Y0 = fp.y + fp.h * 0.42;
          const peaks = [[0, 0.55], [0.17, 0.12], [0.3, 0.42], [0.47, 0], [0.62, 0.38], [0.8, 0.1], [1, 0.5]], pts = [[X0, Y1]];
          peaks.forEach(([u, v]) => pts.push([X0 + u * W, Y0 + v * (Y1 - Y0) * 0.5]));
          pts.push([X0 + W, Y1]);
          const sc = importObject('Montañas', [{ closed: true, op: 'grabado', pts }], []);
          base.push(grp('Montañas del frente', 'grabado', 'restar', [sc, ...feet()]));
          const veins = [[[0.06, 0.78], [0.22, 0.62]], [[0.52, 0.8], [0.7, 0.62]], [[0.76, 0.9], [0.95, 0.74]]].map(([a, b]) => ({ closed: false, op: 'marcado', pts: [[X0 + a[0] * W, fp.y + a[1] * fp.h], [X0 + b[0] * W, fp.y + b[1] * fp.h]] }));
          base.push(importObject('Vetas', veins, []));
        }
        const front = doms.map((o, i) => domOnFront('Dominó ' + (i + 1), o.cx, o.cy, o.rot, o.a, o.b, o.k));
        return { doms, base, front };
        };
        const results = fps.map(decorate), allDoms = results.flatMap(r => r.doms), base = results.flatMap(r => r.base), front = results.flatMap(r => r.front);
        // Fichas de dominó para cortar y pegar encima (puntos calados), en fila a la derecha de las piezas de la caja
        const tiles = allDoms.map((o, i) => grp('Ficha de dominó ' + (i + 1), 'corte', 'restar', [mkRect('Ficha', 'corte', maxX + 15 + i * (TW * o.k + 6), minY, TW * o.k, TH * o.k, 3 * o.k), ...pipsOf(maxX + 15 + i * (TW * o.k + 6) + TW * o.k / 2, minY + TH * o.k / 2, o.k, o.a, o.b, 'corte')]));
        // Asas: una ranura redondeada recortada en cada costado y en su cubierta, cerca del borde de arriba (queda abierta de lado a lado)
        const asas = sides.map(sd => mkRect('Asa', 'corte', sd.x + (sd.w - 44) / 2, sd.y + 14, 44, 12, 6));
        d.shapes.push(...asas, ...base, ...front, grp('Fichas de dominó para pegar', 'corte', 'grupo', tiles));
      } finally { doc = old; }
      return d;
    };
  }
  // Las montañas llevan el borde de arriba ondulado: hay que separar la caja en piezas y recortar el frente
  function dominoWaveFront() {
    const box = doc.shapes.find(x => x.type === 'box');
    if (!box) return;
    separateMany([box]);
    evaluateParams(); evaluateAll();
    if (!CL) return;
    // El frente y la cubierta que va encima se recortan con la misma onda
    const fronts = allShapes().filter(x => x.type === 'import' && x.name && /(Frente|Atrás)$/.test(x.name));
    let last = null;
    for (const front of fronts) {
      const r = evalCache.get(front.id);
      if (!r || !r.bbox) continue;
      const b = r.bbox, wave = [];
      for (let i = 0; i <= 60; i++) { const u = i / 60; wave.push([b.x + u * b.w, b.y + 16 * (1 - Math.cos(2 * Math.PI * u)) / 2 + 6 * Math.sin(4 * Math.PI * u) + 8]); }
      const cutter = [[b.x - 5, b.y - 5], [b.x - 5, wave[0][1]], ...wave, [b.x + b.w + 5, wave[wave.length - 1][1]], [b.x + b.w + 5, b.y - 5]];
      const outline = r.items.flatMap(it => it.polys.filter(p => p.closed)).sort((p, q) => q.pts.length - p.pts.length)[0];
      if (!outline) continue;
      const cut = fromC(booleanOp('restar', [normalize(toC([outline])), normalize(toC([{ closed: true, pts: cutter }]))]));
      if (!cut.length) continue;
      const o = importObject(front.name, cut.map(pl => ({ closed: true, op: 'corte', pts: pl.pts })), []);
      o.from = front.from; o.asm = front.asm;
      const list = listOf(front.id), i = list.indexOf(front);
      list.splice(i, 1, o);
      last = o;
    }
    if (last) { sel = new Set([last.id]); checkpoint(); fullRender(); }
  }
  /* ----- Caja de dominó 4: atrás más alta, costados con curva y asa, rayos al frente ----- */
  const TALL_E = 45;   // cuánto más alta es la parte de atrás (mm)
  function dominoTallTemplate(units, sheet) {
    const d = boxTemplate('dedos', units, sheet, 'no'), K = units === 'in' ? 25.4 : 1, f = mm => fmt(mm / K, 4), E = TALL_E;
    d.name = 'Caja de dominó: atrás alta con rayos';
    d.params = [['ancho', tv(220, units)], ['profundo', tv(130, units)], ['alto', tv(100 + E, units)], ['grosor', units === 'in' ? '0.125' : '3'], ['dedo', tv(10, units)], ['kerf', units === 'in' ? '0.004' : '0.1'], ['sep', tv(5, units)]].map(([name, expr]) => ({ name, expr }));
    Object.assign(d.shapes[0].p, { cubierta: 'si', cubiertaCaras: 'paredes', grosorCub: 'grosor' });
    const old = doc; doc = d;
    try {
      evaluateParams();
      const box = d.shapes[0], m = modelOf(box, false), placed = boxPlacement(box, m);
      let fp = null, maxX = 0, minY = Infinity; const sides = [];
      for (const [q, [px, py]] of placed) {
        if (q.name === 'Cubierta Frente') fp = { x: px, y: py, w: q.w, h: q.h };
        if (/^Cubierta Lado (izquierdo|derecho)$/.test(q.name)) sides.push({ x: px, y: py, w: q.w, h: q.h, left: /izquierdo/.test(q.name) });
        maxX = Math.max(maxX, px + q.w); minY = Math.min(minY, py);
      }
      if (!fp) return d;
      const mkRect = (nm, op, x, y, w, h, r, rot) => node('rect', nm, op, { x: f(x), y: f(y), w: f(w), h: f(h), r: f(r || 0), rot: String(rot || 0) });
      const mkCirc = (nm, op, x, y, dd) => node('circle', nm, op, { x: f(x), y: f(y), d: f(dd), rot: '0' });
      const TW = 24, TH = 46, grp = (nm, op, mode, kids, rot) => node('group', nm, op, { mode, x: '0', y: '0', rot: String(rot || 0) }, kids);
      const pipsOf = (cx, cy, k, a, b, op) => [[a, -TH / 4], [b, TH / 4]].flatMap(([n, oy]) => DOMINO_PIPS[n].map(([px, py]) => mkCirc('Punto', op, cx + px * 5.2 * k, cy + (oy + py * 5.2) * k, 4.4 * k)));
      const tile = (cx, cy, k) => { const r = mkRect('Ficha', 'marcado', cx - TW * k / 2, cy - TH * k / 2, TW * k, TH * k, 3 * k); r.p.relleno = 'blanco'; return r; };
      const domOn = (nm, cx, cy, rot, a, b, k) => grp(nm, 'marcado', 'grupo', [tile(cx, cy, k), node('line', 'Línea', 'marcado', { x: f(cx - TW * k * 0.33), y: f(cy), x2: f(cx + TW * k * 0.33), y2: f(cy) }), ...pipsOf(cx, cy, k, a, b, 'grabado')], rot);
      const foot = (cx, cy, rot, k) => grp('Hueco de ficha', 'grabado', 'grupo', [mkRect('Ficha', 'grabado', cx - TW * k / 2, cy - TH * k / 2, TW * k, TH * k, 3 * k)], rot);
      const nums = (dominoNums[4] && dominoNums[4].length === 3 ? dominoNums[4] : DOMINO_DEFAULTS[4]).map(p => [Math.max(0, Math.min(6, p[0] | 0)), Math.max(0, Math.min(6, p[1] | 0))]);
      // Frente: la parte de arriba (45 mm) se recorta al armar la caja, así que el diseño va en lo que queda
      const y0 = fp.y + E, Hf = fp.h - E, cx0 = fp.x + fp.w / 2, cy0 = y0 + Hf * 0.52;
      const doms = [[cx0 - 40, cy0 + 4, -24], [cx0 + 2, cy0 - 6, 2], [cx0 + 44, cy0 + 2, 22]].map((a, i) => ({ cx: a[0], cy: a[1], rot: a[2], a: nums[i][0], b: nums[i][1], k: 1.12 }));
      const frame = mkRect('Marco', 'marcado', fp.x + 6, y0 + 6, fp.w - 12, Hf - 12, 8);
      const frameFill = mkRect('Marco del diseño', 'grabado', fp.x + 6, y0 + 6, fp.w - 12, Hf - 12, 8);
      const rays = []; const N = 26, R = 600;
      for (let i = 0; i < N; i += 2) {
        const a0 = (i / N) * 2 * Math.PI, a1 = ((i + 1) / N) * 2 * Math.PI, ctr = [cx0, cy0 + 8];
        rays.push({ closed: true, op: 'grabado', pts: [ctr, [ctr[0] + R * Math.cos(a0), ctr[1] + R * Math.sin(a0)], [ctr[0] + R * Math.cos(a1), ctr[1] + R * Math.sin(a1)]] });
      }
      const burst = grp('Rayos', 'grabado', 'intersectar', [frameFill, importObject('Rayos', rays, [])]);
      const base = [grp('Rayos del frente', 'grabado', 'restar', [burst, ...doms.map(o => foot(o.cx, o.cy, o.rot, o.k))]), frame];
      const front = doms.map((o, i) => domOn('Dominó ' + (i + 1), o.cx, o.cy, o.rot, o.a, o.b, o.k));
      // Costados: dos fichas verticales grabadas en la cubierta, en la parte baja (lejos del asa)
      const sideDoms = sides.flatMap((sd, si) => {
        const cx = sd.x + sd.w * 0.5, cy = sd.y + E + (sd.h - E) / 2;
        return [[-26, 0, 3, 5], [26, 0, 6, 2]].map(([dx, dy, a, b], i) => domOn('Dominó lateral ' + (si * 2 + i + 1), cx + dx, cy + dy, 0, a, b, 1.8));
      });
      const tiles = doms.map((o, i) => grp('Ficha de dominó ' + (i + 1), 'corte', 'restar', [mkRect('Ficha', 'corte', maxX + 15 + i * (TW * o.k + 6), minY, TW * o.k, TH * o.k, 3 * o.k), ...pipsOf(maxX + 15 + i * (TW * o.k + 6) + TW * o.k / 2, minY + TH * o.k / 2, o.k, o.a, o.b, 'corte')]));
      d.shapes.push(...base, ...front, ...sideDoms, grp('Fichas de dominó para pegar', 'corte', 'grupo', tiles));
    } finally { doc = old; }
    return d;
  }
  // Al armar: el frente se baja (se recorta la franja de arriba) y los costados bajan con una curva desde el asa de atrás
  function dominoTallFinish() {
    const box = doc.shapes.find(x => x.type === 'box');
    if (!box || !CL) return;
    const E = TALL_E;
    separateMany([box]);
    evaluateParams(); evaluateAll();
    const smooth = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
    const pieces = allShapes().filter(x => x.type === 'import' && x.asm && x.from);
    let last = null;
    const swap = (x, polys, shiftV) => {
      const o = importObject(x.name, polys.map(pl => ({ closed: true, op: 'corte', pts: pl.pts })), []);
      o.from = x.from; o.asm = JSON.parse(JSON.stringify(x.asm));
      if (shiftV && o.asm.ax) o.asm.ax.o = o.asm.ax.o.map((c, i) => c + o.asm.ax.ev[i] * shiftV);   // el origen de la pieza baja con su borde de arriba
      const list = listOf(x.id); list.splice(list.indexOf(x), 1, o);
      last = o; return o;
    };
    const cutOut = (r, cutter) => { const outline = r.items.flatMap(it => it.polys.filter(p => p.closed)).sort((p, q) => q.pts.length - p.pts.length)[0]; return outline ? fromC(booleanOp('restar', [normalize(toC([outline])), normalize(toC([{ closed: true, pts: cutter }]))])) : []; };
    const ul = Math.min;
    for (const x of pieces) {
      const nm = x.asm.name || '', r = evalCache.get(x.id);
      if (!r || !r.bbox) continue;
      const b = r.bbox;
      if (/^(Cubierta )?Frente$/.test(nm)) {
        const cut = cutOut(r, [[b.x - 5, b.y - 5], [b.x + b.w + 5, b.y - 5], [b.x + b.w + 5, b.y + E], [b.x - 5, b.y + E]]);
        if (cut.length) swap(x, cut, E);
      } else if (/^(Cubierta )?Lado (izquierdo|derecho)$/.test(nm)) {
        const left = x.asm.ax.eu[2] > 0, L = b.w, pts = [[b.x - 5, b.y - 5]];   // «left»: el fondo de la caja queda a la derecha del dibujo (depende de cómo se arma cada pieza, no de su nombre)
        for (let i = 0; i <= 48; i++) {
          const xx = b.x - 5 + (L + 10) * i / 48, dist = left ? b.x + L - xx : xx - b.x;
          pts.push([xx, b.y + E * smooth((dist - 0.42 * L) / (0.34 * L))]);
        }
        pts.push([b.x + L + 5, b.y - 5]);
        const cut = cutOut(r, pts);
        if (cut.length) {
          const o = swap(x, cut, 0);
          // asa: ranura redondeada en la parte alta de atrás
          const sw = ul(46, 0.34 * L), sx = left ? b.x + L - 6 - sw : b.x + 6;
          const asa = node('rect', 'Asa', 'corte', { x: fmt(sx / unitMM, 4), y: fmt((b.y + 10) / unitMM, 4), w: fmt(sw / unitMM, 4), h: fmt(14 / unitMM, 4), r: fmt(7 / unitMM, 4), rot: '0' });
          doc.shapes.push(asa);
        }
      }
    }
    if (last) { sel = new Set([last.id]); checkpoint(); fullRender(); }
  }
  /* ================= Llavero edificio en 3D (a color) ================= */
  // Cinco piezas con dedos (frente con argolla, dos costados con ventanas, atrás y base); el diseño va en colores y se ve igual en la vista 3D
  const BUILDING_COLORS = { fachada: '#ead6b2', madera: '#b8773a', base: '#4a4a4a', vidrio: '#5aa9e6', verde: '#3f8f3f' };
  function buildingTemplate(units, sheet) {
    const d = boxTemplate('dedos', units, sheet, 'si'), K = units === 'in' ? 25.4 : 1, f = mm => fmt(mm / K, 4);
    d.name = 'Llavero edificio en 3D';
    d.params = [['ancho', tv(44, units)], ['profundo', tv(24, units)], ['alto', tv(76, units)], ['grosor', units === 'in' ? '0.125' : '3'], ['dedo', tv(6, units)], ['kerf', units === 'in' ? '0.004' : '0.1'], ['sep', tv(4, units)]].map(([name, expr]) => ({ name, expr }));
    const old = doc; doc = d;
    try {
      evaluateParams();
      const box = d.shapes[0], m = modelOf(box, false), placed = boxPlacement(box, m), P = {};
      for (const [q, [px, py]] of placed) P[q.name] = { x: px, y: py, w: q.w, h: q.h };
      const col = BUILDING_COLORS;
      const mkRect = (nm, x, y, w, h2, color, op = 'marcado') => { const s = node('rect', nm, op, { x: f(x), y: f(y), w: f(w), h: f(h2), r: '0', rot: '0', ...(color ? { relleno: color } : {}) }); if (color) s.color = color; return s; };
      const mkLine = (x1, y1, x2, y2) => node('line', 'Marco', 'marcado', { x: f(x1), y: f(y1), x2: f(x2), y2: f(y2) });
      const win = (x, y, w, h2, panes, extra) => { const out = [mkRect('Ventana', x, y, w, h2, col.vidrio)]; for (let i = 1; i < panes; i++) out.push(mkLine(x + w * i / panes, y, x + w * i / panes, y + h2)); return out; };
      const shapes = [];
      // El arte cubre justo el cuerpo de cada pieza (sin contar los dedos, que miden «grosor»): así queda a ras con el resto de la caja
      const g = 3, rowY = (i, top) => top + g + 3 + i * 12.5, rowH = 9;
      if (P.Frente) {
        const fp = P.Frente, ix = fp.x + g, iy = fp.y + g, iw = fp.w - 2 * g, ih = fp.h - 2 * g, x0 = ix + 4.5, ww = iw - 9;
        shapes.push(mkRect('Columna de madera', ix, iy, 4.5, ih, col.madera), mkRect('Columna de madera', ix + iw - 4.5, iy, 4.5, ih, col.madera));
        for (let i = 0; i < 4; i++) shapes.push(...win(x0, rowY(i, fp.y), ww, rowH, 4));
        // entrada: puerta de dos hojas con una ventana a cada lado, y las plantas
        const dh = 16, dy = iy + ih - dh - 1;
        shapes.push(mkRect('Marco de la puerta', x0 + ww * 0.22, dy - 1.5, ww * 0.56, dh + 1.5, '#3a3a3a'), ...win(x0 + ww * 0.25, dy, ww * 0.5, dh - 0.5, 2));
        shapes.push(...win(x0, dy + 1, ww * 0.17, dh - 3, 1), ...win(x0 + ww * 0.83, dy + 1, ww * 0.17, dh - 3, 1));
        for (const cx of [ix + 5.5, ix + iw - 5.5]) { const c = node('circle', 'Planta', 'marcado', { x: f(cx), y: f(iy + ih - 3.5), d: f(6), rot: '0', relleno: col.verde }); c.color = col.verde; shapes.push(c); }
      }
      for (const nm of ['Lado izquierdo', 'Lado derecho']) if (P[nm]) { const sp = P[nm], wx = sp.x + (sp.w - 10) / 2; for (let i = 0; i < 4; i++) shapes.push(mkRect('Ventana', wx, rowY(i, sp.y), 10, rowH, col.vidrio)); }
      d.shapes.push(...shapes);
    } finally { doc = old; }
    return d;
  }
  // Al armar: se separa en piezas, se les da su color y se le pone la argolla (con agujero) al frente
  function buildingFinish() {
    const box = doc.shapes.find(x => x.type === 'box');
    if (!box || !CL) return;
    separateMany([box]);
    evaluateParams(); evaluateAll();
    const colorOf = nm => /Frente$/.test(nm) || /Atr/.test(nm) ? BUILDING_COLORS.fachada : /Lado/.test(nm) ? BUILDING_COLORS.madera : /Base/.test(nm) || /^Tapa/.test(nm) ? BUILDING_COLORS.base : null;
    for (const x of allShapes().filter(x => x.type === 'import' && x.asm && x.from)) { const c = colorOf(x.asm.name || ''); if (c) x.color = c; }
    const front = allShapes().find(x => x.type === 'import' && x.asm && x.asm.name === 'Frente');
    const r = front && evalCache.get(front.id);
    if (r && r.bbox) {
      const b = r.bbox, R = Math.min(8, b.w * 0.2), ey = b.y - R * 0.45, ex = b.x + b.w / 2, circ = (rr, n = 48) => Array.from({ length: n }, (_, i) => [ex + rr * Math.cos(i * 2 * Math.PI / n), ey + rr * Math.sin(i * 2 * Math.PI / n)]);
      const outline = r.items.flatMap(it => it.polys.filter(p => p.closed)).sort((p, q) => q.pts.length - p.pts.length)[0];
      if (outline) {
        const withEar = fromC(booleanOp('unir', [normalize(toC([outline])), normalize(toC([{ closed: true, pts: circ(R) }]))]));
        const cut = withEar.length ? fromC(booleanOp('restar', [normalize(toC(withEar)), normalize(toC([{ closed: true, pts: circ(R * 0.42) }]))])) : [];
        if (cut.length) {
          const o = importObject(front.name, cut.map(pl => ({ closed: true, op: 'corte', pts: pl.pts })), []);
          o.from = front.from; o.asm = JSON.parse(JSON.stringify(front.asm)); o.color = front.color;
          const up = b.y - Math.min(...cut.flatMap(pl => pl.pts.map(q => q[1])));           // cuánto sobresale la argolla por arriba
          if (o.asm.ax) o.asm.ax.o = o.asm.ax.o.map((c, i) => c - o.asm.ax.ev[i] * up);
          const list = listOf(front.id); list.splice(list.indexOf(front), 1, o);
        }
      }
    }
    checkpoint(); fullRender();
  }
  /* ================= Llavero «Ingeniería & Construcción» con el arte del cliente ================= */
  // Usa el dibujo vectorizado (lib/arte-ingenieria.js): la silueta con su agujero se corta y todas las líneas se graban
  const ingenieriaOpts = (() => { try { return JSON.parse(localStorage.getItem('evergreen-love-studio:ingenieria') || '{}'); } catch (e) { return {}; } })();
  function ingenieriaTemplate(units, sheet) {
    const d = newDoc(units), A = window.ARTE_INGENIERIA, o = { l1: 'INGENIERÍA', l2: '& CONSTRUCCIÓN', font: 'bebas', logo: true, tools: true, tel: '', mail: '', ...ingenieriaOpts };
    if (sheet) d.sheet = { ...sheet };
    d.name = 'Llavero Ingeniería & Construcción';
    d.params = [];
    if (!A) return d;
    const old = doc; doc = d;
    try {
      const k = 90;   // ancho en mm
      const sc = pts => pts.map(([x, y]) => [x * k, y * k]);
      const mk = (name, op, loops) => { const ob = importObject(name, loops.map(l => ({ closed: true, op, pts: sc(l) })), []); ob.op = op; return ob; };
      d.shapes.push(mk('Contorno del llavero (corte)', 'corte', [A.cut, A.hole]), mk('Rollo, marco y plano (grabado)', 'grabado', A.groups.resto));
      if (o.logo) d.shapes.push(mk('Logo de edificios (grabado)', 'grabado', A.groups.edificios));
      if (o.tools) d.shapes.push(mk('Escuadra y compás (grabado)', 'grabado', A.groups.tools));
      // El nombre es texto de verdad: se puede cambiar en el panel, y se ajusta al ancho del dibujo original
      const fmtv = mm => fmt(mm / (units === 'in' ? 25.4 : 1), 4), gf = getFont(o.font);
      const capRatio = gf ? Math.abs(gf.charToGlyph('H').getBoundingBox().y2) / gf.unitsPerEm : 0.72;
      [[o.l1, A.text1, 'Línea 1'], [o.l2, A.text2, 'Línea 2']].forEach(([str, b, nm]) => {
        if (!String(str || '').trim()) return;
        const x0 = b[0] * k, y0 = b[1] * k, x1 = b[2] * k, y1 = b[3] * k, w1 = measureTextWidth(String(str), 1, o.font) || 1;
        const size = Math.min((x1 - x0) / w1, (y1 - y0) / Math.max(0.3, capRatio)), w = w1 * size;
        d.shapes.push({ id: uid(), type: 'text', name: nm + ' del nombre', op: 'grabado', p: { texto: String(str), fuente: o.font, x: fmtv((x0 + x1) / 2 - w / 2), y: fmtv(y1), tam: fmtv(size), rot: '0' } });
      });
      // Contacto: una línea bajo el plano, entre el marco de abajo y las medidas (teléfono y correo)
      const contact = [o.tel, o.mail].map(t => String(t || '').trim()).filter(Boolean).join('   |   ');
      if (contact) {
        const cx0 = 0.232 * k, cx1 = 0.665 * k, cy1 = 0.6215 * k, maxH = 0.0185 * k, w1 = measureTextWidth(contact, 1, o.font) || 1, size = Math.min((cx1 - cx0) / w1, maxH / Math.max(0.3, capRatio));
        d.shapes.push({ id: uid(), type: 'text', name: 'Teléfono y correo', op: 'grabado', p: { texto: contact, fuente: o.font, x: fmtv((cx0 + cx1) / 2 - w1 * size / 2), y: fmtv(cy1), tam: fmtv(size), rot: '0' } });
      }
    } finally { doc = old; }
    return d;
  }
  // Antes de crear el llavero se pide el nombre de la empresa (queda como texto editable)
  async function openIngenieriaDialog() {
    const cur = { l1: 'INGENIERÍA', l2: '& CONSTRUCCIÓN', font: 'bebas', logo: true, tools: true, tel: '', mail: '', ...ingenieriaOpts };
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-label': 'Llavero Ingeniería & Construcción' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const l1 = h('input', { type: 'text', value: cur.l1 }), l2 = h('input', { type: 'text', value: cur.l2 }), tel = h('input', { type: 'text', value: cur.tel, placeholder: 'Ej.: 787-555-1234' }), mail = h('input', { type: 'text', value: cur.mail, placeholder: 'Ej.: info@empresa.com' });
    const font = h('select', {}, ...FONTS.map(x => h('option', { value: x.id }, x.name))); font.value = cur.font;
    const mk = (on, label) => { const c = h('input', { type: 'checkbox' }); c.checked = on; return [c, h('label', { class: 'check' }, c, ' ' + label)]; };
    const [logo, logoL] = mk(cur.logo !== false, 'Con el logo de edificios'), [tools, toolsL] = mk(cur.tools !== false, 'Con la escuadra y el compás');
    const row = (label, el) => h('label', { class: 'cw-row' }, h('span', {}, label), el);
    const go = h('button', { class: 'primary' }, 'Crear el llavero');
    go.onclick = async () => {
      Object.assign(ingenieriaOpts, { l1: l1.value, l2: l2.value, font: font.value, logo: logo.checked, tools: tools.checked, tel: tel.value, mail: mail.value });
      try { localStorage.setItem('evergreen-love-studio:ingenieria', JSON.stringify(ingenieriaOpts)); } catch (e) { }
      try { await loadFont(font.value); } catch (e) { }
      close(); loadTemplate('ingenieria');
    };
    dialog.append(h('h2', {}, 'Llavero Ingeniería & Construcción'), h('p', { class: 'tip' }, 'El rollo, el marco y el plano son el arte del dibujo. El nombre de la empresa queda como texto que puedes cambiar cuando quieras (también después, en el panel de la derecha).'),
      h('div', { class: 'cw-form' }, row('Línea 1 (grande)', l1), row('Línea 2 (más pequeña)', l2), row('Tipografía', font), row('Teléfono (opcional)', tel), row('Correo electrónico (opcional)', mail), logoL, toolsL), h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
  }
  /* ================= Llavero «Compás de ingeniería» (A calado / B sólido) ================= */
  // Usa el arte vectorizado de lib/arte-compas.js: la silueta se corta (con el orificio de 4 mm para la anilla) y el dibujo se graba
  function compasTemplate(variant) {
    return function (units, sheet) {
      const d = newDoc(units), A = window.ARTE_COMPAS && window.ARTE_COMPAS[variant];
      if (sheet) d.sheet = { ...sheet };
      d.name = variant === 'A' ? 'Llavero compás de ingeniería (calado)' : 'Llavero compás de ingeniería (sólido)';
      d.params = [];
      if (!A) return d;
      const old = doc; doc = d;
      try {
        const k = (units === 'in' ? 25.4 * 2.5 : 63.5) / A.h;   // alto sugerido: 2.5″ (63.5 mm)
        const sc = pts => pts.map(([x, y]) => [x * k, y * k]);
        const hole = Array.from({ length: 48 }, (_, i) => [A.hole[0] * k + 2 * Math.cos(i * Math.PI / 24), A.hole[1] * k + 2 * Math.sin(i * Math.PI / 24)]);   // orificio de 4 mm
        const mk = (name, op, loops) => { const ob = importObject(name, loops.map(l => ({ closed: true, op, pts: l })), []); ob.op = op; return ob; };
        d.shapes.push(mk('Contorno del llavero (corte)', 'corte', [sc(A.cut), hole, ...A.holes.map(sc)]), mk('Compás (grabado)', 'grabado', A.ink.map(sc)));
      } finally { doc = old; }
      return d;
    };
  }
  const TEMPLATES = {
    'compas-a': compasTemplate('A'),
    'compas-b': compasTemplate('B'),
    ingenieria: ingenieriaTemplate,
    building: buildingTemplate,
    'domino-4': dominoTallTemplate,
    'domino-1': dominoTemplate(1),
    'domino-2': dominoTemplate(2),
    'domino-3': dominoTemplate(3),
    'box-gift-quarter': giftBoxQuarterTemplate,
    'box-dedos': (u, s) => boxTemplate('dedos', u, s),
    'box-planas': (u, s) => boxTemplate('planas', u, s),
    'box-slide': (u, s) => boxTemplate('dedos', u, s, 'deslizante'),
    'box-drawer': (u, s) => boxTemplate('dedos', u, s, 'si', 'si'),
    'box-hinge-lid': (u, s) => boxTemplate('dedos', u, s, 'bisagra'),
    'box-pivot-lid': (u, s) => boxTemplate('dedos', u, s, 'pivote'),
    'box-living-hinge': (u, s) => {
      const d = boxTemplate('dedos', u, s, 'vivo'), inch = u === 'in', q = mm => inch ? fmt(Math.round(mm / 25.4 * 1000) / 1000) : fmt(mm);
      d.params = [['ancho', q(200)], ['profundo', q(130)], ['alto', q(60)], ['grosor', q(3)], ['dedo', q(10)], ['kerf', inch ? '0.004' : '0.1'], ['sep', q(5)]].map(([name, expr]) => ({ name, expr }));
      return d;
    },
    'box-book': (u, s) => {
      const d = boxTemplate('dedos', u, s, 'libro'), inch = u === 'in', q = mm => inch ? fmt(Math.round(mm / 25.4 * 1000) / 1000) : fmt(mm);
      d.params = [['ancho', q(170)], ['profundo', q(235)], ['alto', q(45)], ['grosor', q(4)], ['dedo', q(35)], ['kerf', inch ? '0.004' : '0.1'], ['sep', q(5)]].map(([name, expr]) => ({ name, expr }));
      return d;
    },
    'box-pivot-tab-lid': (u, s) => boxTemplate('dedos', u, s, 'pivoteLengua'),
    basket: basketTemplate,
    typetray: trayTemplate,
    taper: taperTemplate,
    cone: coneTemplate,
    'planter-round': planterTemplate(false),
    'planter-half': planterTemplate(true),
    keychain: keychainTemplate,
    coasters: coasterTemplate,
    hinge: hingeTemplate,
    'kerf-test': kerfTestTemplate,
  };

  /* ================= Vista 3D (Three.js en lib/) ================= */
  // Cómo se coloca cada pieza: ejes u (ancho), v (alto, hacia abajo en el plano) y w (grosor) en el espacio 3D.
  // X = ancho de la caja, Y = altura, Z = profundidad (el frente está en Z = 0).
  const PLACE = {
    front: { eu: [1, 0, 0], ev: [0, -1, 0], ew: [0, 0, 1], out: [0, 0, -1] },
    back: { eu: [-1, 0, 0], ev: [0, -1, 0], ew: [0, 0, -1], out: [0, 0, 1] },
    left: { eu: [0, 0, 1], ev: [0, -1, 0], ew: [1, 0, 0], out: [-1, 0, 0] },
    right: { eu: [0, 0, 1], ev: [0, -1, 0], ew: [-1, 0, 0], out: [1, 0, 0] },
    bottom: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], out: [0, -1, 0] },
    top: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, -1, 0], out: [0, 1, 0] },
  };
  const WOOD = { front: 0xd9b384, back: 0xd9b384, left: 0xc79d68, right: 0xc79d68, bottom: 0xcfa878, top: 0xcfa878 };
  // Colores de madera para ver la caja en 3D (solo la vista; no cambia el diseño ni la exportación)
  const WOOD_TYPES = [
    ['auto', 'Automática (según el material)', null],
    ['abedul', 'Contrachapado / abedul claro', 0xe3c79b], ['pino', 'Pino', 0xe8cf94], ['tilo', 'Tilo (basswood)', 0xe6cfa1],
    ['roble', 'Roble', 0xc9a26a], ['cerezo', 'Cerezo', 0xb9714a], ['nogal', 'Nogal', 0x7a5236], ['caoba', 'Caoba', 0x8c4a32],
    ['negro', 'Negro / ébano', 0x2e2a28], ['blanco', 'Blanco pintado', 0xf1efe9], ['mdf', 'MDF', 0xb59a74], ['acrilico', 'Acrílico transparente', 0xcfe6f0],
    ['otro', 'Otro color (elige tú)…', null], ['rojo', 'Rojo pintado', 0xb3322c], ['verde', 'Verde pintado', 0x4f7d54], ['azul', 'Azul pintado', 0x3f6fa3],
  ];
  const WOOD_KEY = 'evergreen-love-studio:madera3d';
  const woodPick = (() => { try { return { main: 'auto', cover: 'auto', ...(JSON.parse(localStorage.getItem(WOOD_KEY) || '{}') || {}) }; } catch (e) { return { main: 'auto', cover: 'auto' }; } })();
  const woodHex = id => { if (id === 'otro') return woodPick.custom != null ? woodPick.custom : 0xdcb887; const t = WOOD_TYPES.find(w => w[0] === id); return t ? t[2] : null; };
  const shade = (hex, f) => { const r = Math.min(255, Math.round(((hex >> 16) & 255) * f)), g = Math.min(255, Math.round(((hex >> 8) & 255) * f)), b = Math.min(255, Math.round((hex & 255) * f)); return (r << 16) | (g << 8) | b; };
  // Color final de una pieza en 3D: el elegido (con un poco de sombra según la cara) o el de siempre
  function pickWood(orig, place) {
    const base = woodHex(woodPick.main);
    if (base == null) return orig;
    const f = { front: 1.04, back: 1.04, left: 0.94, right: 0.94, bottom: 0.9, top: 1 }[place];
    return shade(base, f === undefined ? 1 : f);
  }
  // Color propio de una pieza (elegido en «3 · Colores»); null si no tiene
  function partColor(s, q) {
    const c = s && s.colors && (s.colors[q.name] ?? s.colors['*']);
    if (c == null) return null;
    return shade(c, { front: 1.04, back: 1.04, left: 0.94, right: 0.94, bottom: 0.9, top: 1 }[q.place] || 1);
  }
  function pickCover(orig) { const base = woodHex(woodPick.cover); return base == null ? orig : base; }
  function placeOrigin(m, q) {
    const { W, D, H, t, fingers } = m;
    const topY = (fingers ? 0 : t) + q.h; // las paredes se apoyan en el piso (con dedos) o sobre la base (sin dedos)
    const z0 = fingers ? 0 : t;
    return { front: [0, topY, 0], back: [W, topY, D], left: [0, topY, z0], right: [W, topY, z0], bottom: [0, 0, 0], top: [0, H, 0] }[q.place];
  }

  const v3 = { open: false, id: null, gid: null, renderer: null, scene: null, camera: null, controls: null, group: null, raf: 0, model: null };

  function init3D() {
    if (v3.renderer) return true;
    const T = window.THREE;
    if (!T || !T.OrbitControls) { msg('Falta lib/three.min.js u OrbitControls.js: la vista 3D no está disponible.'); return false; }
    const host = $('#view3dCanvas');
    try {
      v3.renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
    } catch (e) { msg('Este navegador no permite gráficos 3D (WebGL).'); return false; }
    v3.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    host.append(v3.renderer.domElement);
    v3.scene = new T.Scene();
    v3.camera = new T.PerspectiveCamera(35, 1, 1, 20000);
    v3.scene.add(new T.HemisphereLight(0xfff6ea, 0x8a7a66, 0.6));
    const key = new T.DirectionalLight(0xffffff, 0.6); key.position.set(1.2, 1.4, -1.6); v3.scene.add(key);
    const fill = new T.DirectionalLight(0xffffff, 0.3); fill.position.set(-1.5, 0.6, 1); v3.scene.add(fill);
    v3.controls = new T.OrbitControls(v3.camera, v3.renderer.domElement);
    v3.controls.enableDamping = true;
    v3.group = new T.Group();
    v3.pivot = new T.Group(); // permite girar el modelo (la bandeja de pared se ve de frente)
    v3.scene.add(v3.pivot);
    v3.pivot.add(v3.group);
    new ResizeObserver(resize3D).observe(host);
    return true;
  }
  function resize3D() {
    if (!v3.renderer) return;
    const host = $('#view3dCanvas'), w = host.clientWidth, hh = host.clientHeight;
    if (!w || !hh) return;
    v3.renderer.setSize(w, hh);
    v3.camera.aspect = w / hh;
    v3.camera.updateProjectionMatrix();
  }

  // Vista 3D de piezas que vienen de una caja desagrupada: cada una se arma en su lugar original,
  // con su contorno y tamaño actuales (si agrandas o achicas las piezas, el 3D las sigue)
  function build3DPieces() {
    const T = window.THREE, gid = v3.gid;
    const og = doc.origins && doc.origins[gid], info = og && og.asm;
    const pieces = allShapes().filter(x => x.type === 'import' && x.asm && x.from && x.from.gid === gid);
    const items = [];
    let kSum = 0, kN = 0;
    for (const x of pieces) {
      const a = doc.assets && doc.assets[x.p.asset];
      if (!a || a.kind !== 'vector') continue;
      const w = Math.abs(len(x, 'w')), aspect = a.h / a.w, hh = x.p.prop === 'no' ? Math.abs(len(x, 'h')) : w * aspect, sy = hh / aspect;
      if (![w, hh].every(Number.isFinite) || !w || !hh) continue;
      kSum += w / a.realW + hh / a.realH; kN += 2;
      // Un adorno (torre, silueta…) se extruye por su contorno aunque esté marcado como grabado; solo los cortes de adentro son huecos
      const orn = x.asm.name === 'Adorno';
      const cl = a.polys.filter(pl => pl.closed && pl.pts.length >= 3).map(pl => ({ op: pl.op || 'corte', pts: pl.pts.map(([u, v]) => [u * w, v * sy]) }));
      const cuts = (orn ? cl : cl.filter(c => c.op === 'corte')).map(c => c.pts);
      if (!cuts.length) continue;
      const outer = cuts.reduce((p, q) => polyArea(q) > polyArea(p) ? q : p);
      const holeSrc = orn ? cl.filter(c => c.op === 'corte').map(c => c.pts) : cuts;
      const ox = len(x, 'x'), oy = len(x, 'y'), holes = holeSrc.filter(c => c !== outer && inPoly(c[0], outer)), engr = [];
      // Lo grabado del propio archivo y los dibujos que están encima de la pieza en el lienzo (grabado, marcado, recortes)
      for (const c of cl) if (c.op !== 'corte') engr.push({ closed: true, pts: c.pts, ...(c.op === 'marcado' ? { line: true } : {}) });
      for (const id of evalCache.keys()) {
        const sh = byId(id);
        if (!sh || sh === x || sh.asm || SEPARABLE.has(sh.type)) continue;
        for (const it of worldCache.get(id) || []) {
          const b = bboxOfItems([it]);
          if (!b || !inPoly([b.x + b.w / 2 - ox, b.y + b.h / 2 - oy], outer)) continue;
          const mv = ([px, py]) => [px - ox, py - oy];
          if (it.op === 'grabado' || it.op === 'marcado') {
            for (const pl of it.polys) engr.push({ closed: pl.closed, pts: pl.pts.map(mv), ...(pl.fill ? { fill: pl.fill } : {}), ...(it.op === 'marcado' ? { line: true } : {}) });
            for (const t of it.texts) engr.push({ text: { ...t, x: t.x - ox, y: t.y - oy } });
          } else if (it.op === 'corte') {
            for (const pl of it.polys) if (pl.closed && pl.pts.length >= 3 && pl.pts.every(pt => inPoly(mv(pt), outer))) holes.push(pl.pts.map(mv));
          }
        }
      }
      items.push({ x, outer, holes, engr, w, hh, cover: /Cubierta/.test(x.asm.name || ''), pcolor: /^#[0-9a-f]{6}$/i.test(x.color || '') ? x.color : null });
    }
    if (!info || !items.length) { $('#view3dMsg').hidden = false; $('#view3dMsg').textContent = 'Ya no quedan piezas de esa caja. Usa «Volver a la caja con parámetros» o Deshacer.'; return; }
    $('#view3dMsg').hidden = true;
    for (const c of [...v3.group.children]) {
      c.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
      v3.group.remove(c);
    }
    const k = kN ? kSum / kN : 1, pv = [info.W / 2, info.H / 2, info.D / 2];
    for (const { x, outer, holes, engr, w: pw, hh: ph, cover, pcolor } of items) {
      const ax = x.asm.ax, o = [0, 1, 2].map(i => pv[i] + k * (ax.o[i] - pv[i])); // las posiciones crecen o se encogen con las piezas
      const shape = new T.Shape(outer.map(([u, v]) => new T.Vector2(u, v)));
      for (const hl of holes) shape.holes.push(new T.Path(hl.map(([u, v]) => new T.Vector2(u, v))));
      const geo = new T.ExtrudeGeometry(shape, { depth: info.t, bevelEnabled: false, curveSegments: 1 });
      const mat4 = new T.Matrix4().set(
        ax.eu[0], ax.ev[0], ax.ew[0], o[0],
        ax.eu[1], ax.ev[1], ax.ew[1], o[1],
        ax.eu[2], ax.ev[2], ax.ew[2], o[2],
        0, 0, 0, 1);
      const holder = new T.Group();
      holder.userData.out = ax.out;
      const mesh = new T.Mesh(geo, new T.MeshStandardMaterial({ color: pcolor ? parseInt(pcolor.slice(1), 16) : cover ? pickCover(0xa9743f) : pickWood(0xdcb887), roughness: 0.85, metalness: 0, side: T.DoubleSide }));
      const edges = new T.LineSegments(new T.EdgesGeometry(geo, 20), new T.LineBasicMaterial({ color: 0x6b4a2b }));
      const parts = [mesh, edges];
      if (engr && engr.length) {
        const it = fontOutlines({ op: 'grabado', polys: engr.filter(e => e.pts), texts: engr.filter(e => e.text).map(e => e.text), images: [] });
        const decal = decalMesh(it, pw, ph, { eu: ax.eu, ev: ax.ev, ew: ax.ew }, false);
        if (decal) parts.push(decal);
      }
      for (const obj of parts) { obj.matrixAutoUpdate = false; obj.matrix.copy(mat4); holder.add(obj); }
      v3.group.add(holder);
    }
    $('#view3dTitle').textContent = `${info.name} · piezas desagrupadas, armadas en 3D (${items.length})`;
    v3.model = { W: info.W * k, H: info.H * k, D: info.D * k, t: info.t, wall: info.wall };
    const R3 = Math.hypot(v3.model.W, v3.model.H, v3.model.D);
    if (v3.lastR && Math.abs(R3 / v3.lastR - 1) > 0.005) {
      const kk = R3 / v3.lastR, tg = v3.controls.target, cp = v3.camera.position;
      cp.set(tg.x + (cp.x - tg.x) * kk, tg.y + (cp.y - tg.y) * kk, tg.z + (cp.z - tg.z) * kk);
      v3.controls.update();
    }
    v3.lastR = R3;
    v3.group.position.set(-pv[0], -pv[1], -pv[2]);
    v3.pivot.rotation.x = info.wall ? -Math.PI / 2 : 0;
    applyExplode();
  }

  // Vista 3D de un arte cualquiera (SVG importado, figuras dibujadas…): cada pieza cortada se extruye con el grosor de la madera
  function build3DArt() {
    const T = window.THREE;
    exportItems();
    // cada trazo recuerda el color de vista previa de su figura (solo se ve aquí; no cambia lo que exportas)
    const items = doc.shapes.filter(sh => !sh.hidden).flatMap(sh => ((evalCache.get(sh.id) || { items: [] }).items).map(it => ({ ...it, _color: sh.color || null })));
    const cuts = items.filter(it => it.op === 'corte'), marks = items.filter(it => it.op !== 'corte');
    const tMM = vars.grosor !== undefined && vars.grosor * unitMM > 0 ? vars.grosor * unitMM : 3;
    const closed = cuts.flatMap(it => it.polys.filter(p => p.closed && p.pts.length >= 3));
    const allPts = items.flatMap(it => it.polys.flatMap(p => p.pts));
    for (const c of [...v3.group.children]) {
      c.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
      v3.group.remove(c);
    }
    const msgEl = $('#view3dMsg');
    if (!allPts.length) { msgEl.hidden = false; msgEl.textContent = 'No hay dibujo para mostrar en 3D todavía.'; return; }
    const b = ptsBox(allPts), cx = (b.x0 + b.x1) / 2, cz = (b.y0 + b.y1) / 2;
    const wood = /walnut|nogal/i.test(doc.wood || '') ? 0x6b4a2f : /mahogany|caoba/i.test(doc.wood || '') ? 0x7a3b25 : /acr/i.test(doc.wood || '') ? 0xbfe3f0 : 0xe0bf8a;
    const byColor = new Map();
    for (const it of cuts) {
      const polys = it.polys.filter(p => p.closed && p.pts.length >= 3);
      if (polys.length) byColor.set(it._color, [...(byColor.get(it._color) || []), ...polys]);
    }
    const groups = [];
    for (const [col, polys] of byColor) for (const g of splitPieces(polys)) groups.push({ g, col });
    groups.length = Math.min(groups.length, 400);
    let n = 0;
    for (const { g: grp, col } of groups) {
      const outer = grp.reduce((a, c) => shoelace(c.pts) > shoelace(a.pts) ? c : a);
      const shape = new T.Shape(outer.pts.map(([x, y]) => new T.Vector2(x, -y)));
      for (const hl of grp) if (hl !== outer) shape.holes.push(new T.Path(hl.pts.map(([x, y]) => new T.Vector2(x, -y))));
      const geo = new T.ExtrudeGeometry(shape, { depth: tMM, bevelEnabled: false, curveSegments: 1 });
      geo.rotateX(-Math.PI / 2);
      const holder = new T.Group();
      const mesh = new T.Mesh(geo, new T.MeshStandardMaterial({ color: col ? parseInt(col.slice(1), 16) : pickWood(wood), roughness: 0.85, metalness: 0, side: T.DoubleSide }));
      const edges = new T.LineSegments(new T.EdgesGeometry(geo, 30), new T.LineBasicMaterial({ color: 0x6b4a2b }));
      holder.add(mesh, edges);
      holder.userData.out = [0, 0, 0];
      v3.group.add(holder); n++;
    }
    // Grabado, marcado y líneas de corte abiertas (bisagras): se dibujan sobre las piezas
    const W = b.x1 - b.x0 + 2, H = b.y1 - b.y0 + 2, sc = Math.min(8, 2048 / Math.max(W, H));
    const cv = document.createElement('canvas');
    cv.width = Math.max(2, Math.round(W * sc)); cv.height = Math.max(2, Math.round(H * sc));
    const c = cv.getContext('2d');
    const X = x => (x - b.x0 + 1) * sc, Y = y => (y - b.y0 + 1) * sc;
    const trace = list => { c.beginPath(); for (const p of list) { p.pts.forEach(([x, y], i) => i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))); if (p.closed) c.closePath(); } };
    let drawn = 0;
    for (const it of marks) {
      const col = it._color || (it.op === 'marcado' ? 'rgba(40,70,140,0.9)' : 'rgba(58,32,14,0.88)');
      c.fillStyle = c.strokeStyle = col; c.lineWidth = Math.max(1, 0.25 * sc);
      const cl = it.polys.filter(p => p.closed), op = it.polys.filter(p => !p.closed);
      if (cl.length) { trace(cl); if (it.op === 'grabado') c.fill('evenodd'); else c.stroke(); drawn++; }
      if (op.length) { trace(op); c.stroke(); drawn++; }
      for (const t of it.texts) { c.font = `${t.size * sc}px Arial, sans-serif`; c.textAlign = t.anchor === 'middle' ? 'center' : 'left'; c.save(); c.translate(X(t.x), Y(t.y)); c.rotate((t.rot || 0) * DEG); c.fillText(t.str, 0, 0); c.restore(); drawn++; }
    }
    c.strokeStyle = 'rgba(58,32,14,0.7)'; c.lineWidth = Math.max(1, 0.2 * sc);
    for (const it of cuts) { const op = it.polys.filter(p => !p.closed); if (op.length) { trace(op); c.stroke(); drawn++; } }
    if (drawn) {
      const tex = new T.CanvasTexture(cv);
      tex.anisotropy = v3.renderer.capabilities.getMaxAnisotropy();
      const geo = new T.PlaneGeometry(W, H); geo.rotateX(-Math.PI / 2);
      const plane = new T.Mesh(geo, new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
      plane.position.set((b.x0 + b.x1) / 2, tMM + 0.05, (b.y0 + b.y1) / 2);
      const holder = new T.Group(); holder.add(plane); holder.userData.out = [0, 0, 0];
      v3.group.add(holder);
    }
    v3.group.position.set(-cx, -tMM / 2, -cz);
    v3.pivot.rotation.x = 0;
    v3.model = { W: b.x1 - b.x0, H: tMM, D: b.y1 - b.y0, t: tMM, wall: false };
    msgEl.hidden = n > 0 || drawn > 0;
    if (!n && !drawn) msgEl.textContent = 'No hay nada para mostrar.';
    $('#view3dTitle').textContent = `${doc.name || 'Diseño'} · vista 3D · ${n} pieza(s) de ${fmt(tMM / unitMM, isInch() ? 3 : 1)} ${unitLabel()} de grosor` + (groups.length >= 400 ? ' (se muestran las primeras 400)' : '');
  }

  function build3D() {
    if (v3.art) { build3DArt(); return; }
    if (v3.gid) { build3DPieces(); return; }
    const T = window.THREE, s = byId(v3.id);
    const m = modelOf(s, true);
    $('#view3dMsg').hidden = !!m;
    // Con medidas momentáneamente inválidas (p. ej. al borrar un número) se deja el último modelo a la vista y se avisa
    if (!m) { $('#view3dMsg').textContent = 'Estas medidas no son válidas todavía: revisa que cada lado sea mayor que el grosor de la madera.'; return; }
    for (const c of [...v3.group.children]) {
      c.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
      });
      v3.group.remove(c);
    }
    v3.model = m;
    // Si cambió el tamaño del modelo, la cámara se acerca o se aleja en la misma proporción (mismo ángulo, mismo encuadre)
    const R3 = Math.hypot(m.W, m.H, m.D);
    if (v3.lastR && R3 > 0 && Math.abs(R3 / v3.lastR - 1) > 0.005) {
      const k3 = R3 / v3.lastR, tg = v3.controls.target, cp = v3.camera.position;
      cp.set(tg.x + (cp.x - tg.x) * k3, tg.y + (cp.y - tg.y) * k3, tg.z + (cp.z - tg.z) * k3);
      v3.controls.update();
    }
    v3.lastR = R3;
    const comps = m.dividers.length ? ` · ${Math.max(1, Math.round(num(s, 'divX', 1)))} × ${Math.max(1, Math.round(num(s, 'divZ', 1)))} compartimentos` : '';
    const du = v => fmt(v / unitMM, 3);
    $('#view3dTitle').textContent = s.type === 'taper'
      ? `${s.name} · base ${du(len(s, 'ancho'))} × ${du(len(s, 'prof'))} → boca ${du(len(s, 'anchoArr'))} × ${du(len(s, 'largoArr'))} · alto ${du(len(s, 'alto'))} ${unitLabel()}${s.p.cubierta === 'si' ? ' · con cubierta' : ''}`
      : `${s.name} · ${fmt(m.W / unitMM, 3)} × ${fmt(m.D / unitMM, 3)} × ${fmt(m.H / unitMM, 3)} ${unitLabel()} (exterior)${comps}${m.drawer ? ' · con cajón' : ''}`;
    if (m.planter) {
      build3DPlanter(m, window.THREE);
      v3.group.position.set(-m.W / 2, -m.H / 2, -m.D / 2);
      v3.pivot.rotation.x = 0;
      applyExplode();
      return;
    }
    if (m.cone) {
      build3DCone(m, window.THREE);
      v3.group.position.set(-m.W / 2, -m.H / 2, -m.D / 2);
      v3.pivot.rotation.x = 0;
      applyExplode();
      return;
    }
    const engQs = new Set(engraveTargets(s, m).map(tg => tg.q)), ovs = boxOverlays(s, m);
    for (const q of [...m.panels, ...m.dividers]) {
      if (q.only2d) continue;
      const P = q.axes || PLACE[q.place], o = q.axes ? q.axes.o : placeOrigin(m, q);
      const shape = new T.Shape(q.pts.map(([u, v]) => new T.Vector2(u, v)));
      for (const hl of [...(q.holes || []), ...((ovs.get(q) || { holes: [] }).holes)]) shape.holes.push(new T.Path(hl.map(([u, v]) => new T.Vector2(u, v))));
      const geo = new T.ExtrudeGeometry(shape, { depth: q.th || m.t, bevelEnabled: false, curveSegments: 1 });
      const mat4 = new T.Matrix4().set(
        P.eu[0], P.ev[0], P.ew[0], o[0],
        P.eu[1], P.ev[1], P.ew[1], o[1],
        P.eu[2], P.ev[2], P.ew[2], o[2],
        0, 0, 0, 1);
      const holder = new T.Group();
      // Con cajón, el mueble queda fijo y el control desliza el cajón hacia afuera
      holder.userData.out = m.drawer ? [0, 0, 0] : q.axes ? q.axes.out : P.out;
      holder.userData.slide = !!q.drawer;
      holder.userData.band = !!q.band;
      holder.userData.lid = !!m.hinge && (q.name === 'Tapa' || q.name === 'Cubierta de la tapa' || q.name === 'Cubierta Tapa');
      const mesh = new T.Mesh(geo, new T.MeshStandardMaterial({ color: partColor(s, q) ?? (q.color ? pickCover(q.color) : pickWood(WOOD[q.place] || 0xe2bf8d, q.place)), roughness: 0.85, metalness: 0, side: T.DoubleSide }));
      const edges = new T.LineSegments(new T.EdgesGeometry(geo, 20), new T.LineBasicMaterial({ color: 0x6b4a2b }));
      const parts = [mesh, edges];
      if (engQs.has(q) || ovs.has(q)) {
        const decal = engraveDecal(s, m, q, P, ovs.get(q));
        if (decal) parts.push(decal);
      }
      for (const obj of parts) { obj.matrixAutoUpdate = false; obj.matrix.copy(mat4); holder.add(obj); }
      if (names.on3d && q.name) {
        const xs = q.pts.map(p => p[0]), ys = q.pts.map(p => p[1]), th = q.th || m.t;
        const c = new T.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, th / 2).applyMatrix4(mat4);
        const out = holder.userData.out, k = Math.hypot(m.W, m.H, m.D) * 0.02;
        c.add(new T.Vector3(out[0], out[1], out[2]).multiplyScalar(k));
        holder.add(nameSprite(q.name, c, Math.hypot(m.W, m.H, m.D)));
      }
      v3.group.add(holder);
    }
    v3.group.position.set(-m.W / 2, -m.H / 2, -m.D / 2);
    v3.pivot.rotation.x = m.wall ? -Math.PI / 2 : 0; // bandeja de pared: el frente abierto mira hacia ti
    applyExplode();
  }
  // Etiqueta con el nombre de la pieza, siempre de frente a la cámara
  function nameSprite(text, pos, R) {
    const T = window.THREE, cv = document.createElement('canvas'), fs = 44;
    const c = cv.getContext('2d');
    c.font = `600 ${fs}px sans-serif`;
    cv.width = Math.ceil(c.measureText(text).width) + 28; cv.height = fs + 22;
    c.font = `600 ${fs}px sans-serif`; c.textBaseline = 'middle';
    c.fillStyle = 'rgba(255,255,255,0.88)'; c.beginPath(); c.roundRect ? c.roundRect(0, 0, cv.width, cv.height, 16) : c.rect(0, 0, cv.width, cv.height); c.fill();
    c.fillStyle = '#2b2118'; c.fillText(text, 14, cv.height / 2 + 2);
    const tex = new T.CanvasTexture(cv);
    const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    const h = R * 0.07;
    sp.scale.set(h * cv.width / cv.height, h, 1);
    sp.position.copy(pos); sp.renderOrder = 10;
    return sp;
  }
  // Maceta: pared curva (cilindro o medio cilindro con pared recta), base con pestañas, refuerzo y aros
  function build3DPlanter(m, T) {
    const p = m.planter, cx = m.W / 2, cz = p.half ? p.R : m.D / 2;
    const mat = c => new T.MeshStandardMaterial({ color: pickWood(c), roughness: 0.85, metalness: 0, side: T.DoubleSide });
    const add = (geos, color, out, pos, rotX) => {
      const holder = new T.Group();
      for (const geo of geos) {
        const mesh = new T.Mesh(geo, mat(color));
        const edges = new T.LineSegments(new T.EdgesGeometry(geo, 25), new T.LineBasicMaterial({ color: 0x6b4a2b }));
        for (const o of [mesh, edges]) { o.position.set(...pos); holder.add(o); }
      }
      holder.userData.out = out;
      v3.group.add(holder);
    };
    const flat = (pts, holes, y, depth) => {
      const sh = new T.Shape(pts.map(([x, z]) => new T.Vector2(x, -z)));
      for (const hl of holes || []) sh.holes.push(new T.Path(hl.map(([x, z]) => new T.Vector2(x, -z))));
      const g = new T.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 1 });
      g.rotateX(-Math.PI / 2);
      g.translate(0, y, 0);
      return g;
    };
    // Pared: cinta que sigue el recorrido real de la tira, con las líneas de la bisagra dibujadas encima
    const sc = Math.min(8, 2048 / Math.max(p.L, p.H)), cv = document.createElement('canvas');
    cv.width = Math.max(2, Math.round(p.L * sc)); cv.height = Math.max(2, Math.round(p.H * sc));
    const cx2 = cv.getContext('2d');
    cx2.fillStyle = '#' + pickWood(0xdcb887).toString(16).padStart(6, '0'); cx2.fillRect(0, 0, cv.width, cv.height);
    cx2.strokeStyle = '#4a2f16'; cx2.lineWidth = Math.max(1, 0.35 * sc); cx2.lineCap = 'round';
    cx2.beginPath();
    for (const [a, b] of p.hl) { cx2.moveTo(a[0] * sc, a[1] * sc); cx2.lineTo(b[0] * sc, b[1] * sc); }
    cx2.stroke();
    const tex = new T.CanvasTexture(cv);
    tex.anisotropy = v3.renderer.capabilities.getMaxAnisotropy();
    const N = Math.min(900, Math.max(24, Math.ceil(p.L / 2))), ribbon = off => {
      const pos = [], uv = [], idx = [];
      for (let i = 0; i <= N; i++) {
        const sP = p.L * i / N, { p: pt, n } = p.pathAt(Math.min(sP, p.L - 1e-6));
        const x = pt[0] + n[0] * off, z = pt[1] + n[1] * off;
        pos.push(x, 0, z, x, m.H, z); uv.push(sP / p.L, 0, sP / p.L, 1);
        if (i) { const a = (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
      g.setIndex(idx); g.computeVertexNormals();
      return g;
    };
    const wallHolder = new T.Group();
    for (const off of [m.t / 2, -m.t / 2]) {
      const g = ribbon(off), mesh = new T.Mesh(g, new T.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0, side: T.DoubleSide }));
      mesh.position.set(cx, 0, cz); wallHolder.add(mesh);
    }
    wallHolder.userData.out = [0, 0, 0];
    v3.group.add(wallHolder);
    add([flat(p.basePlan, null, 0, m.t)], 0xcfa878, [0, -1, 0], [cx, 0, cz]);
    if (p.reinf) add([flat(p.reinf, null, m.t, m.t)], 0xb98b5a, [0, 1, 0], [cx, 0, cz]);
    for (const rg of p.rings) add([flat(rg.outer, [rg.inner], m.H - rg.y - m.t / 2, m.t)], 0xb98b5a, [0, 1, 0], [cx, 0, cz]);
  }
  // Cono: la pared se dibuja como superficie cónica (la bisagra viva no se ve en 3D) y la base como disco
  function build3DCone(m, T) {
    const c = m.cone, cx = m.W / 2, cz = m.D / 2;
    const add = (geo, color, y, out) => {
      const holder = new T.Group();
      const mesh = new T.Mesh(geo, new T.MeshStandardMaterial({ color: pickWood(color), roughness: 0.85, metalness: 0, side: T.DoubleSide }));
      const edges = new T.LineSegments(new T.EdgesGeometry(geo, 20), new T.LineBasicMaterial({ color: 0x6b4a2b }));
      for (const o of [mesh, edges]) { o.position.set(cx, y, cz); holder.add(o); }
      holder.userData.out = out;
      v3.group.add(holder);
    };
    add(new T.CylinderGeometry(c.Rt, c.Rb, c.H, 96, 1, true), 0xd9b384, m.t + c.H / 2, [0, 0, 0]);
    if (c.base) add(new T.CylinderGeometry(c.Rbase, c.Rbase, m.t, 96), 0xcfa878, m.t / 2, [0, -1, 0]);
  }
  // Grabado en 3D: se dibuja en una textura (color madera quemada) pegada a la cara exterior de la pieza.
  const imgCache = new Map();
  function engraveDecal(s, m, q, P, ov) {
    const T = window.THREE;
    const base = boxEngraving(s, m, new Map([[q, [0, 0]]]));
    const extra = ov && ov.engr, has = extra && (extra.polys.length || extra.texts.length || extra.images.length);
    const it0 = base || has ? { op: 'grabado', polys: [...(base ? base.polys : []), ...(has ? extra.polys : [])], texts: [...(base ? base.texts : []), ...(has ? extra.texts : [])], images: [...(base ? base.images : []), ...(has ? extra.images : [])] } : null;
    const it = it0 && fontOutlines(it0);
    if (!it) return null;
    return decalMesh(it, q.w, q.h, P, q.name === 'Tapa deslizante', m.t);
  }
  // Textura transparente con el grabado de una pieza (qw × qh mm), pegada a su cara de afuera
  function decalMesh(it, qw, qh, P, lid, tt) {
    const T = window.THREE;
    const q = { w: qw, h: qh };
    const w0 = lid ? tt + 0.06 : -0.06; // cara exterior (la tapa deslizante mira hacia +w)
    // En el modelo algunas piezas quedan reflejadas; se refleja la textura para que se lea igual que la pieza real
    const cross = [P.eu[1] * P.ev[2] - P.eu[2] * P.ev[1], P.eu[2] * P.ev[0] - P.eu[0] * P.ev[2], P.eu[0] * P.ev[1] - P.eu[1] * P.ev[0]];
    const dot = cross[0] * P.ew[0] + cross[1] * P.ew[1] + cross[2] * P.ew[2];
    const flip = lid ? dot > 0 : dot < 0;
    const sc = Math.min(10, 2048 / Math.max(q.w, q.h));
    const cv = document.createElement('canvas');
    cv.width = Math.max(2, Math.round(q.w * sc)); cv.height = Math.max(2, Math.round(q.h * sc));
    const tex = new T.CanvasTexture(cv);
    tex.anisotropy = v3.renderer.capabilities.getMaxAnisotropy();
    const draw = () => {
      const ctx = cv.getContext('2d');
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.save();
      if (flip) { ctx.translate(cv.width, 0); ctx.scale(-1, 1); }
      ctx.scale(sc, sc);
      ctx.fillStyle = ctx.strokeStyle = 'rgba(58, 32, 14, 0.88)';
      const closed = it.polys.filter(pl => pl.closed), open = it.polys.filter(pl => !pl.closed);
      const trace = list => { ctx.beginPath(); for (const pl of list) { pl.pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); if (pl.closed) ctx.closePath(); } };
      // Figuras con «relleno» (fichas de dominó): se pintan de marfil con un borde fino y los puntos oscuros van encima
      // Lo «marcado» (línea de score) se dibuja solo como línea, no como relleno oscuro
      const white = closed.filter(pl => pl.fill), dark = closed.filter(pl => !pl.fill && !pl.line), scored = closed.filter(pl => pl.line && !pl.fill);
      for (const pl of white) { ctx.save(); ctx.fillStyle = pl.fill === 'blanco' ? '#f7f1e2' : pl.fill; ctx.strokeStyle = 'rgba(58, 32, 14, 0.9)'; ctx.lineWidth = 0.4; trace([pl]); ctx.fill('evenodd'); ctx.stroke(); ctx.restore(); }
      if (dark.length) { trace(dark); ctx.fill('evenodd'); }
      if (scored.length) { trace(scored); ctx.lineWidth = 0.3; ctx.stroke(); }
      if (open.length) { trace(open); ctx.lineWidth = 0.3; ctx.stroke(); }
      for (const t of it.texts) {
        ctx.save();
        ctx.translate(t.x, t.y); ctx.rotate(t.rot * DEG);
        ctx.font = `${t.size}px Arial, Helvetica, sans-serif`;
        ctx.textAlign = t.anchor === 'middle' ? 'center' : 'left';
        ctx.fillText(t.str, 0, 0);
        ctx.restore();
      }
      for (const g of it.images) {
        let img = imgCache.get(g.href);
        if (!img) { img = new Image(); img.src = g.href; imgCache.set(g.href, img); }
        if (!img.complete) { img.addEventListener('load', () => { draw(); tex.needsUpdate = true; }, { once: true }); continue; }
        ctx.save();
        ctx.translate(g.x, g.y); ctx.rotate(g.rot * DEG);
        ctx.globalAlpha = 0.85; ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(img, 0, 0, g.w, g.h);
        ctx.restore();
      }
      ctx.restore();
    };
    draw();
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute([0, 0, w0, q.w, 0, w0, q.w, q.h, w0, 0, q.h, w0], 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    return new T.Mesh(geo, new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: T.DoubleSide }));
  }

  function applyExplode() {
    const m = v3.model;
    if (!m) return;
    const e = parseFloat($('#explode').value) || 0, o = parseFloat($('#openLid').value) || 0, dist = Math.max(m.W, m.D, m.H) * 0.45 * e;
    const T = window.THREE, hingeOn = !!(m.hinge && m.hingePivot && T);
    const maxDeg = m.hingeMax || 110, ang = o * maxDeg * Math.PI / 180, P = hingeOn ? new T.Vector3(...m.hingePivot) : null;
    for (const holder of v3.group.children) {
      const [x, y, z] = holder.userData.out || [0, 0, 0];
      holder.rotation.set(0, 0, 0);
      holder.position.set(x * dist, y * dist, z * dist);
      if (hingeOn && holder.userData.lid) {
        // La tapa (con su cubierta) gira sobre la bisagra; además se separa con las demás piezas
        if (m.hingeAxis === 'z') holder.rotation.set(0, 0, ang); else holder.rotation.set(ang, 0, 0);
        holder.position.add(P.clone().sub(P.clone().applyEuler(holder.rotation)));
        if (m.hingeShift) holder.position.x -= m.hingeShift * Math.min(1, ang / Math.PI);
      }
      if (holder.userData.band) holder.visible = o > 0.02;
      if (holder.userData.slide && m.drawer) holder.position.z = -o * m.drawer.Dd * 0.85;
    }
    const lidW = $('#openLidWrap'), expW = $('#explodeWrap');
    if (lidW) lidW.hidden = !(hingeOn || m.drawer);
    if (expW) expW.hidden = !!m.drawer;
    $('#openLidLabel').textContent = m.drawer ? (o > 0.01 ? 'Cajón abierto' : 'Abrir cajón') : o > 0.01 ? `Tapa abierta ${Math.round(o * maxDeg)}°` : 'Abrir la tapa';
    $('#explodeLabel').textContent = 'Separar piezas';
  }
  function fit3D() {
    const m = v3.model;
    if (!m) return;
    const R = Math.hypot(m.W, m.H, m.D);
    if (v3.art) v3.camera.position.set(0, R * 1.25, R * 1.0); else v3.camera.position.set(R * 0.95, R * 0.8, -R * 1.45);
    v3.controls.target.set(0, 0, 0);
    v3.controls.update();
    v3.lastR = R;
  }


  /* ----- Estudio de plantilla: opciones a la izquierda, 3D en el centro, detalles y descargas a la derecha ----- */
  const LID_STYLES = [
    ['no', 'Abierta'], ['si', 'Tapa con dedos'], ['deslizante', 'Tapa deslizante'], ['bisagra', 'Lengüeta y cubierta'],
    ['pivote', 'Espigas'], ['pivoteLengua', 'Espigas y lengüeta'], ['vivo', 'Bisagra viva'], ['libro', 'Caja libro'],
  ];
  const lidIcon = k => {
    const box = '<rect x="6" y="14" width="28" height="13" rx="1"/>';
    const lid = {
      no: '<path d="M6 14h28" stroke-dasharray="2 2"/>',
      si: '<rect x="5" y="9" width="30" height="5" rx="1"/>',
      deslizante: '<rect x="14" y="9" width="24" height="4" rx="1"/><path d="M8 7h8M13 5l3 2-3 2"/>',
      bisagra: '<path d="M5 14l4-9h26l-2 9"/><rect x="17" y="3" width="6" height="3"/>',
      pivote: '<path d="M5 14l4-9h26l-2 9"/><circle cx="6" cy="12" r="2"/>',
      pivoteLengua: '<path d="M5 14l4-9h26l-2 9"/><circle cx="6" cy="12" r="2"/><rect x="17" y="14" width="6" height="3"/>',
      vivo: '<path d="M5 14l4-9h26l-2 9"/><path d="M5 14c2 2 3-2 5 0" />',
      libro: '<path d="M5 14l-3-3h8M5 14l4-9h26l-2 9"/><path d="M2 11v3M4 11v3"/>',
    }[k] || '';
    return `<svg viewBox="0 0 40 30" width="40" height="30" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${box}${lid}</svg>`;
  };
  const ASSEMBLY = {
    no: ['Une las cuatro paredes con sus dedos (un poco de pegamento si quieres que quede fija).', 'Mete la base entre las paredes.'],
    si: ['Une las paredes con sus dedos y mete la base.', 'La tapa se encaja con los mismos dedos: pégala al final.'],
    deslizante: ['Une las paredes y mete la base.', 'La tapa entra por las ranuras de los lados; revisa que corra suave.'],
    bisagra: ['Arma las paredes y la base.', 'Pega el soporte de bisagra por fuera de la pared de atrás, a la altura de la tapa.', 'Pasa la lengüeta de la tapa por la ranura del soporte y pega la cubierta encima de la tapa.'],
    pivote: ['Arma las paredes con la base y pega el apoyo en U por dentro, debajo de la tapa.', 'Mete las espigas de la tapa en los agujeros de los lados antes de cerrar la última pared.'],
    pivoteLengua: ['Arma las paredes con la base y pega el apoyo en U por dentro.', 'Mete las espigas de la tapa en los agujeros de los lados.', 'La lengüeta al frente queda en la muesca: sirve para levantar la tapa.'],
    libro: ['Dobla suavemente la banda de la bisagra varias veces.', 'Mete las pestañas de las paredes largas en las ranuras de la base y pon las paredes de los extremos: se traban entre sí por las muescas.', 'Pega las paredes por dentro si quieres; la tapa se cierra sobre ellas.'],
    vivo: ['Dobla suavemente la banda de la bisagra varias veces antes de armar.', 'Une las paredes por sus dedos y pégalas sobre la base.', 'Cierra la tapa sobre la caja: el hueco del frente deja meter el dedo.'],
  };
  let v3SizesEl = null;
  function build3DLeft() {
    const box = $('#v3Style');
    if (!box) return;
    const s = v3.id && byId(v3.id);
    if (!v3SizesEl) v3SizesEl = $('#v3Sizes');
    box.replaceChildren();
    if (!s || v3.art || v3.gid) { $('#v3Left').hidden = true; return; }
    $('#v3Left').hidden = false;
    const m = v3.model;
    const apply = fn => { fn(); checkpoint(); fullRender(); build3DLeft(); build3DRight(); };
    const uu = v => fmt(v / unitMM, isInch() ? 2 : 1);
    // Secciones numeradas (1 · Caja, 2 · Construcción) y tarjetas con su título y el valor elegido a la derecha
    const part = (n, title) => box.append(h('div', { class: 'v3part' }, `${n} · ${title}`));
    const card = (title, value) => { const c = h('section', { class: 'v3grp' }, h('div', { class: 'v3grp-h' }, h('b', {}, title), value ? h('span', {}, value) : null)); box.append(c); return c; };
    const isBox = s.type === 'box' && s.p.pared !== 'si' && s.p.cajon !== 'si';
    part(1, s.type === 'box' ? 'Caja' : 'Pieza');
    if (isBox) {
      const cur = s.p.tapa || 'si', label = (LID_STYLES.find(x => x[0] === cur) || [0, ''])[1];
      const c = card('Estilo de la caja', label);
      const grid = h('div', { class: 'v3cards' });
      for (const [k, lb] of LID_STYLES) {
        const b = h('button', { class: 'v3card' + (cur === k ? ' active' : ''), title: LID_OPTS[k], 'aria-pressed': String(cur === k) });
        b.innerHTML = lidIcon(k) + `<span>${lb}</span>`;
        b.onclick = () => apply(() => { s.p.tapa = k; if (['pivote', 'pivoteLengua', 'vivo', 'bisagra', 'libro'].includes(k)) s.p.uniones = 'dedos'; if (k === 'libro') s.p.medidas = 'exteriores'; });
        grid.append(b);
      }
      c.append(grid);
    }
    // Medidas: exterior / interior, deslizadores con número, y las dos medidas a la vista
    const sz = card('Medidas', ' ');
    sz.querySelector('.v3grp-h span').classList.add('v3hdr-size');
    const canInner = s.type === 'box' && s.p.tapa !== 'libro';
    if (canInner) {
      const inner = s.p.medidas === 'interiores';
      const setMode = mode => apply(() => {
        // la caja no cambia: se pasan las medidas a la otra forma de medir
        const before = boxModel(s, true);
        s.p.medidas = mode;
        const after = boxModel(s, true);
        if (!before || !after) return;
        for (const [key, d] of [['ancho', after.W - before.W], ['profundo', after.D - before.D], ['alto', after.H - before.H]]) {
          const v = len(s, key) - d; if (!(v > 0)) continue;
          setSizeParam(s, key, v / unitMM);
        }
      });
      sz.append(h('div', { class: 'v3row' },
        h('button', { class: 'v3chip' + (!inner ? ' active' : ''), onclick: () => inner && setMode('exteriores') }, 'Medida exterior'),
        h('button', { class: 'v3chip' + (inner ? ' active' : ''), onclick: () => !inner && setMode('interiores') }, 'Medida interior')));
    }
    sz.append(v3SizesEl);
    build3DSizes();
    sz.append(h('div', { class: 'v3dims' }));
    updateDims3D();
    part(2, 'Construcción');
    // Grosor de la madera
    if (s.p.t !== undefined) {
      const cur = len(s, 't', 3), near = FIT_THICK.find(x => Math.abs(x[1] - cur) < 0.3);
      const c = card('Grosor de la madera', `${fmt(cur / unitMM, isInch() ? 3 : 1)} ${unitLabel()}`);
      const sel2 = h('select', { 'aria-label': 'Grosor de la madera' }, ...FIT_THICK.map(([l, v]) => h('option', { value: String(v) }, l)), h('option', { value: 'otro' }, near ? 'Otro…' : `Actual: ${fmt(cur / unitMM, 3)} ${unitLabel()}`));
      sel2.value = near ? String(near[1]) : 'otro';
      sel2.onchange = () => {
        if (sel2.value === 'otro') return;
        const mm = parseFloat(sel2.value), nm = String(s.p.t).trim(), q = doc.params.find(p => p.name === nm);
        apply(() => { if (q) q.expr = fmt(mm / unitMM, 4); else s.p.t = fmt(mm / unitMM, 4); });
      };
      c.append(sel2);
    }
    if (isBox) {
      const need = ['pivote', 'pivoteLengua', 'vivo', 'libro'].includes(s.p.tapa);
      const un = s.p.uniones || 'dedos';
      card('Uniones', un === 'dedos' ? 'Con dedos' : 'Para pegar').append(h('div', { class: 'v3row' },
        ...[['dedos', 'Con dedos'], ['planas', 'Para pegar']].map(([k, label]) => h('button', { class: 'v3chip' + (un === k ? ' active' : ''), disabled: need && k === 'planas' ? '' : null, onclick: () => apply(() => { s.p.uniones = k; }) }, label))));
      if (s.p.tapa !== 'libro') {
        const cv = s.p.cubierta || 'no';
        card('Cubierta de otra madera', cv === 'si' ? 'Con cubierta' : 'Sin cubierta').append(h('div', { class: 'v3row' },
          ...[['no', 'Sin cubierta'], ['si', 'Con cubierta']].map(([k, label]) => h('button', { class: 'v3chip' + (cv === k ? ' active' : ''), onclick: () => apply(() => { s.p.cubierta = k; }) }, label))));
      }
    }
    // Colores por pieza (solo la vista 3D; no cambia el corte)
    const names = [...new Set([...m.panels, ...m.dividers].filter(q => !q.only2d).map(q => q.name))];
    if (names.length && !m.cone && !m.planter) {
      part(3, 'Colores');
      const cols = s.colors || {}, hex = n => '#' + (n & 0xffffff).toString(16).padStart(6, '0');
      const target = v3.paint && (v3.paint === '*' || names.includes(v3.paint)) ? v3.paint : '*';
      const c = card('Pintar piezas', target === '*' ? 'Todas' : target);
      const setColor = col => apply(() => {
        s.colors = { ...(s.colors || {}) };
        if (target === '*') { s.colors = col == null ? {} : { '*': col }; } else if (col == null) delete s.colors[target]; else s.colors[target] = col;
        if (!Object.keys(s.colors).length) delete s.colors;
      });
      const sw = h('div', { class: 'v3sw' });
      for (const [id, nm, col] of WOOD_TYPES) {
        if (col == null) continue;
        sw.append(h('button', { class: 'v3swatch', style: `background:${hex(col)}`, title: nm, 'aria-label': nm, onclick: () => setColor(col) }));
      }
      const pick = h('input', { type: 'color', class: 'v3swatch v3swatch-custom', title: 'Otro color…', 'aria-label': 'Otro color', value: hex(target === '*' ? (cols['*'] ?? 0xdcb887) : (cols[target] ?? cols['*'] ?? 0xdcb887)) });
      pick.onchange = () => setColor(parseInt(pick.value.slice(1), 16));
      sw.append(pick, h('button', { class: 'v3chip', onclick: () => setColor(null) }, target === '*' ? 'Quitar colores' : 'Quitar'));
      const list = h('div', { class: 'v3row v3pieces' }, ...[['*', 'Todas'], ...names.map(n => [n, n])].map(([k, label]) => {
        const cc = k === '*' ? cols['*'] : cols[k];
        return h('button', { class: 'v3chip' + (target === k ? ' active' : ''), onclick: () => { v3.paint = k; build3DLeft(); } },
          cc != null ? h('i', { class: 'v3dot', style: `background:${hex(cc)}` }) : null, label);
      }));
      c.append(list, sw);
    }
    resize3D();
  }
  // Medidas exterior y por dentro (se actualizan al mover los deslizadores)
  function updateDims3D() {
    const el = $('#v3Style .v3dims'), hd = $('#v3Style .v3hdr-size'), s = v3.id && byId(v3.id), m = v3.model;
    if (!el || !s || !m) return;
    const uu = v => fmt(v / unitMM, isInch() ? 2 : 1), ext = `${uu(m.W)} × ${uu(m.D)} × ${uu(m.H)}`;
    if (hd) hd.textContent = `${ext} ${unitLabel()}`;
    let inn = m.inner || null;
    if (!inn && s.type === 'box' && !m.drawer) {
      // lo que la caja suma a la medida por dentro (paredes, base y tapa), igual que «Medida interior»
      const a = boxModel({ ...s, p: { ...s.p, medidas: 'exteriores' } }, true), b = boxModel({ ...s, p: { ...s.p, medidas: 'interiores' } }, true);
      if (a && b) inn = [m.W - (b.W - a.W), m.D - (b.D - a.D), m.H - (b.H - a.H)];
    }
    el.replaceChildren(h('div', {}, h('small', {}, 'Exterior'), h('b', {}, ext)));
    if (inn && inn.every(v => v > 0)) el.append(h('div', {}, h('small', {}, 'Por dentro'), h('b', {}, `${uu(inn[0])} × ${uu(inn[1])} × ${uu(inn[2])}`)));
  }
  // Cambia una medida de la figura: si es un parámetro, el parámetro; si es un número, la figura (valor en unidades del documento)
  function setSizeParam(s, key, v) {
    const nm = String(s.p[key]).trim(), q = doc.params.find(p => p.name === nm);
    if (q) q.expr = fmt(v, 4); else s.p[key] = fmt(v, 4);
  }
  // Panel derecho: resumen, avisos, armado y descargas
  function build3DRight() {
    const box = $('#v3Right');
    if (!box) return;
    const s = v3.id && byId(v3.id), m = v3.model;
    box.replaceChildren();
    if (!s || !m || v3.art || v3.gid) { box.hidden = true; return; }
    box.hidden = false;
    const row = (k, v) => h('div', { class: 'v3kv' }, h('span', {}, k), h('b', {}, v));
    const u = v => fmt(v / unitMM, isInch() ? 2 : 1);
    const cut = (m.panels || []).filter(q => !q.only2d);
    const area = cut.reduce((a2, q) => a2 + Math.abs(shoelace(q.pts)) - (q.holes || []).reduce((z, hl) => z + Math.abs(shoelace(hl)), 0), 0);
    const flat = (m.layout || []).flat().filter(Boolean);
    const sheet = doc.sheet, over = flat.filter(q => !((q.w <= sheet.w && q.h <= sheet.h) || (q.h <= sheet.w && q.w <= sheet.h)));
    let packW = 0, packH = 0, packOver = false;
    if (!over.length && flat.length) {
      const x0 = len(s, 'x'), y0 = len(s, 'y');
      for (const [q, [px, py]] of boxPlacement(s, m)) { packW = Math.max(packW, px + q.w - x0); packH = Math.max(packH, py + q.h - y0); }
      packOver = packW > sheet.w - Math.max(0, x0) + 0.01 || packH > sheet.h - Math.max(0, y0) + 0.01;
    }
    box.append(h('div', { class: 'v3sec' }, 'Detalles'),
      row('Exterior', `${u(m.W)} × ${u(m.D)} × ${u(m.H)} ${unitLabel()}`),
      row('Grosor', `${fmt(m.t / unitMM, isInch() ? 3 : 1)} ${unitLabel()}`),
      row('Piezas', String(flat.length + (m.dividers || []).length)),
      row('Madera (solo piezas)', isInch() ? `${fmt(area / 645.16, 0)} in²` : `${fmt(area / 100, 0)} cm²`),
      h('div', { class: 'v3sec' }, 'Revisión'),
      over.length
        ? h('p', { class: 'v3check bad' }, `${over.length} pieza(s) no caben en tu plancha de ${u(sheet.w)} × ${u(sheet.h)} ${unitLabel()}: ${over.map(q => q.name).join(', ')}.`)
        : packOver
        ? h('p', { class: 'v3check bad' }, `Cada pieza cabe, pero juntas piden ${u(packW)} × ${u(packH)} ${unitLabel()} y tu plancha es de ${u(sheet.w)} × ${u(sheet.h)}. Usa «Acomodar» o una plancha más grande.`)
        : h('p', { class: 'v3check ok' }, `Todo cabe en tu plancha de ${u(sheet.w)} × ${u(sheet.h)} ${unitLabel()} (cambia la plancha en Propiedades → Documento).`));
    const steps = s.type === 'box' ? (ASSEMBLY[s.p.tapa || 'si'] || []) : [];
    if (steps.length) box.append(h('div', { class: 'v3sec' }, 'Armado'), h('ol', { class: 'v3steps' }, ...steps.map(t => h('li', {}, t))));
    box.append(h('div', { class: 'v3sec' }, 'Descargar'),
      h('div', { class: 'v3row' },
        h('button', { class: 'primary', onclick: () => withFonts(exportSVG) }, 'SVG'),
        h('button', { class: 'primary', onclick: () => withFonts(exportDXF) }, 'DXF'),
        h('button', { onclick: saveFile }, 'Guardar')),
      currentUserTpl() ? h('button', { class: 'primary wide', title: 'Guarda lo que cambiaste dentro de tu plantilla', onclick: () => { saveChangesToTemplate(); build3DRight(); } }, `Guardar cambios en «${currentUserTpl().name}»`) : null,
      currentUserTpl() ? h('button', { class: 'v3link', title: 'Vuelve a abrir tu plantilla como la guardaste', onclick: () => { const t = currentUserTpl(); loadDoc(JSON.parse(JSON.stringify(t.doc))); doc.userTpl = t.id; checkpoint(); fullRender(); fitView(); const so = doc.shapes.find(x => ['box', 'taper', 'cone', 'basket', 'planter'].includes(x.type)); if (so) { sel = new Set([so.id]); open3D(so.id); } } }, 'Volver a como la guardé')
        : doc.template && TEMPLATES[doc.template] ? h('button', { class: 'v3link', title: 'Vuelve a abrir esta plantilla con sus medidas de fábrica', onclick: () => loadTemplate(doc.template) }, 'Empezar de nuevo') : null);
  }

  // Pestañas del centro: la caja en 3D o el plano de corte (las piezas planas sobre tu plancha)
  let tab3D = '3d';
  function setTab3D(k) {
    tab3D = k;
    for (const [id, on] of [['#v3Tab3d', k === '3d'], ['#v3TabPlan', k === 'plan']]) { const b = $(id); if (b) { b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); } }
    $('#view3dCanvas').classList.toggle('off', k !== '3d');
    $('#v3Float').hidden = k !== '3d';
    $('#v3Plan').hidden = k !== 'plan';
    $('.view3d-help').hidden = k !== '3d';
    if (k === 'plan') buildPlan3D(); else resize3D();
  }
  function buildPlan3D() {
    const el = $('#v3Plan');
    if (!el || el.hidden) return;
    el.replaceChildren();
    const s = v3.id && byId(v3.id), m = v3.model;
    if (!s || !m || !m.layout || v3.art || v3.gid) { el.append(h('p', { class: 'v3plan-empty' }, 'El plano de corte se ve en las plantillas (cajas, macetas, canastas…). Tu diseño está en el lienzo.')); return; }
    const placed = boxPlacement(s, m), sheet = doc.sheet;
    let x0 = 0, y0 = 0, x1 = sheet.w, y1 = sheet.h;
    for (const [q, [px, py]] of placed) { x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px + q.w); y1 = Math.max(y1, py + q.h); }
    const W = x1 - x0, H = y1 - y0, pad = Math.max(W, H) * 0.04, fs = Math.max(W, H) / 55;
    const svg = svgEl('svg', { viewBox: `${x0 - pad} ${y0 - pad - fs * 1.6} ${W + 2 * pad} ${H + 2 * pad + fs * 1.6}`, class: 'v3plan-svg', role: 'img', 'aria-label': 'Plano de corte' });
    svgEl('rect', { x: 0, y: 0, width: sheet.w, height: sheet.h, class: 'v3plan-sheet' }, svg);
    const tx = svgEl('text', { x: 0, y: -fs * 0.5, 'font-size': fs, class: 'v3plan-lbl' }, svg);
    tx.textContent = `Tu plancha: ${fmt(sheet.w / unitMM, isInch() ? 2 : 0)} × ${fmt(sheet.h / unitMM, isInch() ? 2 : 0)} ${unitLabel()}`;
    const path = (pts, close) => 'M' + pts.map(([x, y]) => `${+x.toFixed(2)} ${+y.toFixed(2)}`).join('L') + (close ? 'Z' : '');
    for (const [q, [px, py]] of placed) {
      const g = svgEl('g', { transform: `translate(${px} ${py})` }, svg);
      const out = px < -0.01 || py < -0.01 || px + q.w > sheet.w + 0.01 || py + q.h > sheet.h + 0.01;
      svgEl('path', { d: [q.pts, ...(q.holes || [])].map(pl => path(pl, true)).join(''), 'fill-rule': 'evenodd', class: 'v3plan-piece' + (out ? ' out' : '') }, g);
      for (const ln of q.lines || []) svgEl('path', { d: path(ln, false), class: 'v3plan-line' }, g);
      if (q.w > fs * 4 && q.h > fs * 1.4) {
        const lb = svgEl('text', { x: q.w / 2, y: q.h / 2, 'font-size': Math.min(fs, q.h / 3), 'text-anchor': 'middle', 'dominant-baseline': 'middle', class: 'v3plan-name' }, g);
        lb.textContent = q.name;
      }
    }
    el.append(svg);
    const outN = [...placed].filter(([q, [px, py]]) => px + q.w > sheet.w + 0.01 || py + q.h > sheet.h + 0.01).length;
    el.append(h('p', { class: 'v3plan-note' + (outN ? ' bad' : '') }, outN ? `${outN} pieza(s) se salen de tu plancha (en naranja). Achica la caja, usa «Acomodar» o cambia la plancha en Propiedades → Documento.` : 'Todas las piezas caben en tu plancha. Las líneas rojas se cortan.'));
  }

  // El estudio 3D se acomoda al ancho que tenga: ancho = 3 columnas; medio = sin detalles; angosto = opciones arriba
  function layout3D() {
    const el = $('#view3d');
    if (!el || el.hidden) return;
    const wd = el.clientWidth;
    el.classList.toggle('compact', wd < 1150);
    el.classList.toggle('tiny', wd < 760);
    resize3D();
    // si la ventana cambió mucho de tamaño, se vuelve a encuadrar la caja para que no quede fuera de vista
    const cw = $('#view3dCanvas').clientWidth;
    if (v3.model && v3.lastW && Math.abs(cw - v3.lastW) > v3.lastW * 0.15) fit3D();
    if (cw) v3.lastW = cw;
  }
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => layout3D()).observe($('#view3d'));

  /* ----- Vista 3D: cámara rápida, guardar imagen y medidas con deslizadores ----- */
  function setCam3D(kind) {
    const m = v3.model;
    if (!m) return;
    v3.controls.autoRotate = false; $('#v3Spin').classList.remove('active');
    const R = Math.hypot(m.W, m.H, m.D), tg = v3.controls.target;
    if (kind === 'home') fit3D();
    else if (kind === 'top') v3.camera.position.set(tg.x, tg.y + R * 1.9, tg.z + 0.01);
    else if (kind === 'front') v3.camera.position.set(tg.x + R * 0.55, tg.y + R * 0.4, tg.z - R * 2.3);   // de frente pero un poco de lado y desde arriba, para que se note el volumen
    v3.controls.update();
  }
  function saveImage3D() {
    if (!v3.renderer) return;
    v3.renderer.render(v3.scene, v3.camera);
    v3.renderer.domElement.toBlob(b => {
      if (!b) { msg('No se pudo guardar la imagen.'); return; }
      const url = URL.createObjectURL(b), a2 = document.createElement('a');
      a2.href = url; a2.download = (safeName() || 'caja') + '-3d.png'; document.body.append(a2); a2.click(); a2.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      msg('Imagen guardada en Descargas.');
    }, 'image/png');
  }
  // Deslizadores de ancho / profundo / alto de la caja que se está viendo (solo cajas paramétricas)
  const SIZE_KEYS = { box: [['ancho', 'Ancho'], ['profundo', 'Profundo'], ['alto', 'Alto']], taper: [['ancho', 'Ancho abajo'], ['prof', 'Largo abajo'], ['alto', 'Alto']], planter: [['d', 'Diámetro'], ['alto', 'Alto']], cone: [['d', 'Diámetro abajo'], ['alto', 'Alto']], basket: [['ancho', 'Ancho'], ['profundo', 'Fondo'], ['alto', 'Alto']] };
  // Pone en los deslizadores las medidas de ahora (cuando cambian los Parámetros u otra cosa)
  function syncSizes3D() {
    const box = v3SizesEl, s = v3.id && byId(v3.id);
    if (!box || box.hidden || !s) return;
    for (const inp of box.querySelectorAll('input[type=range][data-key]')) {
      if (document.activeElement === inp) continue;
      const cur = len(s, inp.dataset.key);
      if (!Number.isFinite(cur) || cur <= 0) continue;
      inp.value = String(Math.round(cur / unitMM * 1000) / 1000);
      const out = inp.parentElement.querySelector('.v3size-val');
      if (out && document.activeElement !== out) out.value = fmt(cur / unitMM, isInch() ? 3 : 1);
    }
  }
  let sizeBase = null;
  function build3DSizes() {
    const box = v3SizesEl;
    if (!box) return;
    const s = v3.id && byId(v3.id), keys = s && SIZE_KEYS[s.type];
    box.replaceChildren();
    box.hidden = !keys || !!v3.art || !!v3.gid;
    if (box.hidden) return;
    evaluateParams();
    sizeBase = sizeBase && sizeBase.id === s.id ? sizeBase : { id: s.id, v: {} };
    for (const [key, label] of keys) {
      if (s.p[key] === undefined) continue;
      const cur = len(s, key); if (!Number.isFinite(cur) || cur <= 0) continue;
      if (sizeBase.v[key] === undefined) sizeBase.v[key] = cur;
      const base = sizeBase.v[key], u = unitMM;
      const rng = h('input', { type: 'range', min: String(Math.round(base * 0.4 / u * 100) / 100), max: String(Math.round(base * 2.5 / u * 100) / 100), step: isInch() ? '0.0625' : '1', value: String(Math.round(cur / u * 1000) / 1000), 'aria-label': label, 'data-key': key });
      const out = h('input', { type: 'number', class: 'v3size-val', step: isInch() ? '0.0625' : '0.5', min: '0', value: fmt(cur / u, isInch() ? 3 : 1), 'aria-label': `${label} (${unitLabel()})` });
      const set = v => { setSizeParam(s, key, v); liveRender(); syncParamInputs(); };
      rng.addEventListener('input', () => {
        const v = parseFloat(rng.value); if (!(v > 0)) return;
        out.value = fmt(v, isInch() ? 3 : 1);
        set(v);
      });
      rng.addEventListener('change', () => { checkpoint(); fullRender(); });
      // escribir el número: el deslizador se estira si el número queda fuera de su rango
      out.addEventListener('input', () => {
        const v = parseFloat(out.value); if (!(v > 0)) return;
        if (v < parseFloat(rng.min)) rng.min = String(v);
        if (v > parseFloat(rng.max)) rng.max = String(v);
        rng.value = String(v);
        set(v);
      });
      out.addEventListener('change', () => { checkpoint(); fullRender(); });
      box.append(h('div', { class: 'v3size' }, h('span', { class: 'v3size-l' }, label), rng, out, h('span', { class: 'v3size-u' }, unitLabel())));
    }
  }

  function loop3D() {
    if (!v3.open) return;
    v3.controls.update();
    v3.renderer.render(v3.scene, v3.camera);
    v3.raf = requestAnimationFrame(loop3D);
  }
  /* ================= Armar en 3D las piezas planas de un archivo (caja con dedos o pegada) ================= */
  const FACES = { front: 'Frente', back: 'Atrás', left: 'Lado izquierdo', right: 'Lado derecho', bottom: 'Base', top: 'Tapa', plate: 'Placa de caja libro (tapa + bisagra + base)', ad_left: 'Adorno pegado al lado izquierdo', ad_right: 'Adorno pegado al lado derecho', ad_front: 'Adorno pegado al frente', ad_back: 'Adorno pegado atrás', none: 'No usar' };
  // Contornos de una pieza importada en sus propias medidas (0..w, 0..h), igual que los arma la vista 3D
  function localPolys(s) {
    const a = doc.assets && doc.assets[s.p.asset];
    if (!a || a.kind !== 'vector') return null;
    const w = Math.abs(len(s, 'w')), aspect = a.h / a.w, hh = s.p.prop === 'no' ? Math.abs(len(s, 'h')) : w * aspect, sy = hh / aspect;
    if (![w, hh].every(Number.isFinite) || !w || !hh) return null;
    const cl = a.polys.filter(pl => pl.closed && pl.pts.length >= 3).map(pl => pl.pts.map(([u, v]) => [u * w, v * sy]));
    if (!cl.length) return null;
    const outer = cl.reduce((p2, q) => polyArea(q) > polyArea(p2) ? q : p2);
    return { w, h: hh, outer, holes: cl.filter(c => c !== outer) };
  }
  // ¿Tiene cortes de bisagra viva? (muchos huecos finos y largos)
  const hingeSlitCount = s => { const P = localPolys(s); return P ? P.holes.filter(hl => { const b = ptsBox(hl), mn = Math.min(b.x1 - b.x0, b.y1 - b.y0), mx = Math.max(b.x1 - b.x0, b.y1 - b.y0); return mn < 3 && mx > 4 * mn; }).length : 0; };
  // Caja libro de un archivo: la placa (tapa + bisagra viva + base) queda abierta y plana, y cada pared se para
  // en las ranuras de la base que coinciden con sus pestañas (mismo número, mismo ancho y misma separación).
  function assembleLibro(plateS, wallSs, t) {
    const P = localPolys(plateS);
    if (!P) return { err: 'No se pudo leer la placa.' };
    const tol = Math.max(0.8, 0.3 * t), slots = [], slits = [];
    for (const hl of P.holes) {
      const b = ptsBox(hl), dw = b.x1 - b.x0, dh = b.y1 - b.y0, mn = Math.min(dw, dh), mx = Math.max(dw, dh), it = { b, c: [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], vert: dh > dw };
      if (mx >= 2 * t && mx >= 2.5 * mn && Math.abs(mn - t) <= tol) slots.push(it);
      else if (mn < 0.75 * t && mx > 4 * mn) slits.push(it);
    }
    if (slits.length < 6) return { err: 'No encontré la bisagra viva (los cortes finos) en la placa.' };
    const vertical = slits.filter(s => s.vert).length >= slits.length / 2;
    const A = vertical ? 0 : 1, Z = 1 - A, lo = vertical ? 'x0' : 'y0', hi = vertical ? 'x1' : 'y1';
    const hb0 = Math.min(...slits.map(s => s.b[lo])), hb1 = Math.max(...slits.map(s => s.b[hi]));
    const onHi = slots.filter(s => s.c[A] > hb1), onLo = slots.filter(s => s.c[A] < hb0);
    const baseHi = onHi.length >= onLo.length, base = baseHi ? onHi : onLo;
    if (base.length < 2) return { err: 'La app cree que esta pieza es la placa de una «caja libro», pero no encontró dónde entra la base. Si tu caja no es de tipo libro, abre «Madera y tipo de unión» y elige «Con dedos» o «Para pegar».' };
    // En 3D la base empieza en x = 0 junto a la bisagra; z sigue a lo largo de la bisagra
    const sg = baseHi ? 1 : -1, uh = baseHi ? hb1 : hb0, toX = a => sg * (a - uh);
    const plateAx = { eu: A === 0 ? [sg, 0, 0] : [0, 0, 1], ev: A === 0 ? [0, 0, 1] : [sg, 0, 0], ew: [0, 1, 0], o: [-sg * uh, 0, 0], out: [0, -1, 0] };
    // Ranuras agrupadas por línea: cada línea es el lugar de una pared
    const groups = [];
    for (const s of base) {
      const major = s.vert ? 1 : 0, alongX = major === A, a0 = s.b[major ? 'y0' : 'x0'], a1 = s.b[major ? 'y1' : 'x1'];
      const iv = alongX ? [toX(a0), toX(a1)].sort((p2, q) => p2 - q) : [a0, a1];
      const line = alongX ? s.c[Z] : toX(s.c[A]);
      let g = groups.find(q => q.alongX === alongX && Math.abs(q.line - line) < t);
      if (!g) { g = { alongX, line, iv: [] }; groups.push(g); }
      g.iv.push(iv);
    }
    for (const g of groups) g.iv.sort((p2, q) => p2[0] - q[0]);
    // Cada pared: se buscan sus pestañas en cada borde largo y se comparan con las ranuras de cada línea
    const cands = [], skipped = [];
    for (const ws of wallSs) {
      const W = localPolys(ws);
      if (!W) { skipped.push(ws.name); continue; }
      const pts = W.outer, n = pts.length, dims = [W.w, W.h];
      for (const L of [0, 1]) for (const side of [0, 1]) {
        const Hx = 1 - L, lineV = side ? dims[Hx] : 0, iv = [];
        for (let i = 0; i < n; i++) {
          const p2 = pts[i], q = pts[(i + 1) % n];
          if (Math.abs(p2[Hx] - lineV) < 0.3 && Math.abs(q[Hx] - lineV) < 0.3 && Math.abs(q[L] - p2[L]) > 0.5) iv.push([Math.min(p2[L], q[L]), Math.max(p2[L], q[L])]);
        }
        iv.sort((a2, b2) => a2[0] - b2[0]);
        const tabs = [];
        for (const r of iv) { const l2 = tabs[tabs.length - 1]; if (l2 && r[0] <= l2[1] + 0.3) l2[1] = Math.max(l2[1], r[1]); else tabs.push([...r]); }
        if (!tabs.length) continue;
        for (const g of groups) {
          if (g.iv.length !== tabs.length) continue;
          const sc = g.iv.map(r => (r[0] + r[1]) / 2);
          for (const dir of [1, -1]) {
            const tt = dir === 1 ? tabs : [...tabs].reverse(), tc = tt.map(r => (r[0] + r[1]) / 2);
            const off = sc.reduce((a2, c, i) => a2 + c - dir * tc[i], 0) / sc.length;
            const err = Math.max(...sc.map((c, i) => Math.abs(c - (dir * tc[i] + off))));
            const wOk = g.iv.every((r, i) => Math.abs((r[1] - r[0]) - (tt[i][1] - tt[i][0])) <= Math.max(1.5, 0.15 * (r[1] - r[0])));
            if (wOk && err <= Math.max(1.5, 0.03 * dims[L])) cands.push({ ws, L, side, g, dir, off, err, ext: dims[Hx] });
          }
        }
      }
    }
    cands.sort((a2, b2) => a2.err - b2.err);
    const doneW = new Set(), doneG = new Set(), out = [{ s: plateS, ax: plateAx, name: 'Placa' }];
    let Hmax = 0;
    for (const c of cands) {
      if (doneW.has(c.ws) || doneG.has(c.g)) continue;
      doneW.add(c.ws); doneG.add(c.g);
      const { L, side, g, dir, off, ext } = c, Hx = 1 - L, sb = side ? -1 : 1, yb = side ? ext : 0;
      // las pestañas bajan dentro de la placa (y = 0 a grosor); la pared se para encima, centrada en su ranura
      const world = (lu, lv) => { const l = [lu, lv][L], q = [lu, lv][Hx], y = sb * q + yb, al = dir * l + off; return g.alongX ? [al, y, g.line] : [g.line, y, al]; };
      const o0 = world(0, 0), e1 = world(1, 0).map((v, i) => v - o0[i]), e2 = world(0, 1).map((v, i) => v - o0[i]);
      const ew = g.alongX ? [0, 0, 1] : [1, 0, 0];
      out.push({ s: c.ws, ax: { eu: e1, ev: e2, ew, o: o0.map((v, i) => v - ew[i] * t / 2), out: g.alongX ? [0, 0, -1] : [-1, 0, 0] }, name: g.alongX ? 'Pared larga' : 'Pared del extremo' });
      Hmax = Math.max(Hmax, ext);
    }
    for (const ws of wallSs) if (!doneW.has(ws) && !skipped.includes(ws.name)) skipped.push(ws.name);
    // Todo dentro de 0..W, 0..D para centrar la vista
    const cs = [[0, 0], [P.w, 0], [0, P.h], [P.w, P.h]].map(([u, v]) => [0, 1, 2].map(i => plateAx.o[i] + plateAx.eu[i] * u + plateAx.ev[i] * v));
    const x0 = Math.min(...cs.map(c => c[0])), x1 = Math.max(...cs.map(c => c[0])), z0 = Math.min(...cs.map(c => c[2])), z1 = Math.max(...cs.map(c => c[2]));
    for (const r of out) { r.ax.o = [r.ax.o[0] - x0, r.ax.o[1], r.ax.o[2] - z0]; }
    const Wd = x1 - x0, Dd = z1 - z0;
    for (const r of out) if (r.name !== 'Placa') { const g = r.ax; if (g.ew[2]) g.out = [0, 0, g.o[2] < Dd / 2 ? -1 : 1]; else g.out = [g.o[0] < (Wd / 2) ? -1 : 1, 0, 0]; }
    return { out, skipped, W: Wd, D: Dd, H: Math.max(Hmax, t) };
  }
  function suggestFaces(pcs) {
    const near = (a, b) => Math.abs(a - b) <= Math.max(1.5, 0.02 * Math.max(a, b));
    const same = (a, b) => Math.abs(a - b) <= Math.max(0.6, 0.004 * Math.max(a, b)); // piezas gemelas: casi idénticas
    const groups = [];
    for (const p of pcs) {
      const lo = Math.min(p.w, p.h), hi = Math.max(p.w, p.h);
      let g = groups.find(q => same(q.lo, lo) && same(q.hi, hi));
      if (!g) { g = { lo, hi, items: [] }; groups.push(g); }
      g.items.push(p);
    }
    groups.sort((a, b) => b.lo * b.hi - a.lo * a.hi);
    const out = new Map(pcs.map(p => [p.i, { face: 'none', rot: false }]));
    // 4 piezas iguales (caja de planta cuadrada): son dos pares de paredes
    const pairs = [], singles = [];
    for (const g of groups) {
      if (g.items.length >= 4) { pairs.push({ ...g, items: g.items.slice(0, 2) }, { ...g, items: g.items.slice(2, 4) }); for (const it of g.items.slice(4)) singles.push({ ...g, items: [it] }); }
      else if (g.items.length >= 2) pairs.push(g);
      else singles.push(g);
    }
    let base = null, lid = null, walls = [];
    if (pairs.length >= 3) { base = pairs[0].items[0]; lid = pairs[0].items[1]; walls = [pairs[1], pairs[2]]; }
    else if (pairs.length === 2 && singles.length) {
      base = singles[0].items[0]; walls = pairs;
      // una segunda pieza casi del tamaño de la base es la tapa (puede ser un poco más chica si va por dentro)
      const s2 = singles[1] && singles[1].items[0];
      if (s2 && Math.abs(Math.max(s2.w, s2.h) - Math.max(base.w, base.h)) <= 0.12 * Math.max(base.w, base.h) && Math.abs(Math.min(s2.w, s2.h) - Math.min(base.w, base.h)) <= 0.12 * Math.min(base.w, base.h)) lid = s2;
    }
    else if (pairs.length === 2) { walls = pairs; }
    if (!walls.length) return out;
    const bw = base ? Math.max(base.w, base.h) : Math.max(walls[0].hi, walls[1].hi), bd = base ? Math.min(base.w, base.h) : Math.min(walls[0].lo, walls[1].lo);
    if (base) out.set(base.i, { face: 'bottom', rot: base.w < base.h });
    if (lid) out.set(lid.i, { face: 'top', rot: lid.w < lid.h });
    // Frente y atrás comparten el ancho mayor de la base; los lados, el menor
    const frontG = walls.find(g => near(g.hi, bw) || near(g.lo, bw)) || walls[0], sideG = walls.find(g => g !== frontG) || walls[1];
    const place = (g, a, b, faceA, faceB, dim) => g.items.slice(0, 2).forEach((p, k) => out.set(p.i, { face: k ? faceB : faceA, rot: !near(p.w, dim) && !near(p.w, p.h) }));
    place(frontG, 0, 0, 'front', 'back', bw);
    if (sideG) place(sideG, 0, 0, 'left', 'right', bd);
    return out;
  }
  /* ================= Agrandar una pieza plana sumando una medida (sin deformar dedos ni ranuras) ================= */
  // Se busca una línea (en el centro, donde no haya dedos ni ranuras) y se separa todo lo que queda a un lado de ella.
  function stretchPolys(polys, texts, A, delta) {
    const closed = polys.filter(p => p.closed && p.pts.length >= 3);
    const outer = closed.length ? closed.reduce((a, c) => shoelace(c.pts) > shoelace(a.pts) ? c : a) : polys[0];
    if (!outer) return { polys, texts, at: null };
    const ob = ptsBox(outer.pts), lo = A ? ob.y0 : ob.x0, hi = A ? ob.y1 : ob.x1, L = hi - lo, m = Math.min(12, L * 0.15);
    const ext = p => { const b = ptsBox(p.pts); return A ? [b.y0, b.y1, b.x1 - b.x0, b.y1 - b.y0] : [b.x0, b.x1, b.x1 - b.x0, b.y1 - b.y0]; };
    // Los dedos del contorno (bordes rectos y cortos) no se estiran: su posición se conserva
    const pts = outer.pts, n = pts.length, prot = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]), straight = Math.min(dx, dy) < 0.02 * Math.max(dx, dy, 1e-9);
      if (d < 12 && d > 0.8 && straight) prot.push([Math.min(a[A], b[A]) - 2, Math.max(a[A], b[A]) + 2]);
    }
    prot.sort((p, q) => p[0] - q[0]);
    const merged = [];
    for (const r of prot) { const l = merged[merged.length - 1]; if (l && r[0] <= l[1]) l[1] = Math.max(l[1], r[1]); else merged.push([Math.max(lo, r[0]), Math.min(hi, r[1])]); }
    const prLen = merged.reduce((t, r) => t + Math.max(0, r[1] - r[0]), 0), Lu = L - prLen;
    if (!(Lu > L * 0.25)) return { polys, texts, at: null };
    const k = 1 + delta / Lu;
    // contorno y líneas largas: el estiramiento se reparte parejo en todo lo que no son dedos
    const fOut = x => {
      let free = Math.max(0, Math.min(x, hi) - lo);
      for (const r of merged) free -= Math.max(0, Math.min(x, r[1]) - Math.max(lo, r[0]));
      return x + (k - 1) * Math.max(0, free);
    };
    // adorno interior: se escala parejo desde las orillas (donde están los dedos y las ranuras)
    const kk = (L - 2 * m + delta) / (L - 2 * m);
    const fIn = x => x <= lo + m ? x : x >= hi - m ? x + delta : lo + m + (x - (lo + m)) * kk;
    const mv = (q, f) => A ? [q[0], f(q[1])] : [f(q[0]), q[1]];
    const out = polys.map(p => {
      if (p === outer) return { ...p, pts: p.pts.map(q => mv(q, fOut)) };
      const [c0, c1, w, h] = ext(p), mid = (c0 + c1) / 2;
      if (Math.max(w, h) <= 15) { const sh = (mid < lo + m ? mid : mid > hi - m ? mid + delta : fIn(mid)) - mid; return { ...p, pts: p.pts.map(q => A ? [q[0], q[1] + sh] : [q[0] + sh, q[1]]) }; } // ranuras y agujeros chicos: solo se mueven
      if (c0 >= lo + m - 0.5 && c1 <= hi - m + 0.5) return { ...p, pts: p.pts.map(q => mv(q, fIn)) };
      return { ...p, pts: p.pts.map(q => mv(q, fOut)) };
    });
    const txt = texts.map(t => { const v = A ? t.y : t.x, sh = (v < lo + m ? v : v > hi - m ? v + delta : fIn(v)) - v; return A ? { ...t, y: t.y + sh } : { ...t, x: t.x + sh }; });
    return { polys: out, texts: txt, at: (lo + hi) / 2 };
  }
  // Reemplaza una pieza importada por la misma pieza estirada (A: 0 = ancho, 1 = alto) en delta mm; devuelve la nueva figura
  function stretchShape(s, A, delta) {
    const r = evalCache.get(s.id);
    if (!r || !(delta > 0)) return s;
    const polys = r.items.flatMap(it => it.polys.map(p => ({ closed: p.closed, op: it.op, pts: p.pts.map(q => [q[0], q[1]]) })));
    const texts = r.items.flatMap(it => it.texts.map(t => ({ ...t, op: it.op })));
    if (r.items.some(it => (it.images || []).length) || !polys.length) return s;
    const res = stretchPolys(polys, texts, A, delta);
    if (res.at === null) return s;
    const o = importObject(s.name, res.polys, res.texts);
    o.op = s.op;
    if (s.from) o.from = s.from;
    const list = listOf(s.id), i = list.indexOf(s);
    list.splice(i, 1, o);
    return o;
  }
  /* ================= Adorno crucigrama ================= */
  // Puntos de cada letra (como en el juego de fichas de letras)
  const TILE_POINTS = { A: 1, E: 1, I: 1, O: 1, U: 1, L: 1, N: 1, R: 1, S: 1, T: 1, D: 2, G: 2, B: 3, C: 3, M: 3, P: 3, F: 4, H: 4, V: 4, W: 4, Y: 4, K: 5, J: 8, X: 8, Q: 10, Z: 10 };
  const cleanWord = w => w.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
  // Acomoda las palabras como un crucigrama: cada una cruza a otra por una letra que comparten
  function crosswordLayout(words) {
    const grid = new Map(), key = (x, y) => x + ',' + y, at = (x, y) => grid.get(key(x, y));
    const placed = [];
    const fits = (w, x, y, dx, dy) => {
      let cross = 0;
      if (at(x - dx, y - dy) || at(x + dx * w.length, y + dy * w.length)) return -1;
      for (let i = 0; i < w.length; i++) {
        const cx = x + dx * i, cy = y + dy * i, c = at(cx, cy);
        if (c) { if (c !== w[i]) return -1; cross++; continue; }
        if (at(cx + dy, cy + dx) || at(cx - dy, cy - dx)) return -1;   // no pegada a otra palabra de lado
      }
      return cross;
    };
    const put = (w, x, y, dx, dy) => { for (let i = 0; i < w.length; i++) grid.set(key(x + dx * i, y + dy * i), w[i]); placed.push({ w, x, y, dx, dy }); };
    const box = () => { const ks = [...grid.keys()].map(k => k.split(',').map(Number)); return { x0: Math.min(...ks.map(k => k[0])), x1: Math.max(...ks.map(k => k[0])), y0: Math.min(...ks.map(k => k[1])), y1: Math.max(...ks.map(k => k[1])) }; };
    const list = words.slice().sort((a, b) => b.length - a.length);
    if (!list.length) return null;
    put(list[0], 0, 0, 1, 0);
    for (const w of list.slice(1)) {
      let best = null;
      for (const p of placed) for (let i = 0; i < p.w.length; i++) for (let j = 0; j < w.length; j++) {
        if (p.w[i] !== w[j]) continue;
        const dx = p.dy ? 1 : 0, dy = p.dx ? 1 : 0;                 // perpendicular a la palabra que cruza
        const x = p.x + p.dx * i - dx * j, y = p.y + p.dy * i - dy * j;
        const c = fits(w, x, y, dx, dy);
        if (c < 1) continue;
        const b = box(), nx0 = Math.min(b.x0, x, x + dx * (w.length - 1)), nx1 = Math.max(b.x1, x, x + dx * (w.length - 1)), ny0 = Math.min(b.y0, y, y + dy * (w.length - 1)), ny1 = Math.max(b.y1, y, y + dy * (w.length - 1));
        const wd = nx1 - nx0 + 1, ht = ny1 - ny0 + 1, score = c * 10 - Math.max(wd, ht) * 3 - Math.abs(wd - ht) - wd * ht * 0.2;
        if (!best || score > best.score) best = { score, x, y, dx, dy };
      }
      if (best) put(w, best.x, best.y, best.dx, best.dy);
      else { const b = box(); put(w, b.x0, b.y1 + 2, 1, 0); }      // si no cruza con nada, va debajo
    }
    const b = box();
    return { cells: [...grid.entries()].map(([k, ch]) => { const [x, y] = k.split(',').map(Number); return { x: x - b.x0, y: y - b.y0, ch }; }), cols: b.x1 - b.x0 + 1, rows: b.y1 - b.y0 + 1 };
  }
  // Todas las piezas del adorno en mm, con el centro en (0,0)
  function crosswordParts(o) {
    const words = o.names.split(/[\n,;]+/).map(cleanWord).filter(Boolean).slice(0, 12);
    const lay = crosswordLayout(words), D = o.width, R = D / 2, out = [];
    const famY = R * 0.62, hasFam = !!o.family.trim(), hasYear = !!String(o.year).trim();
    out.push({ k: 'circle', x: 0, y: 0, d: D, op: 'corte', role: 'aro' });
    if (o.loop) out.push({ k: 'circle', x: 0, y: -R - D * 0.03, d: D * 0.1, op: 'corte', role: 'aro' }, { k: 'circle', x: 0, y: -R - D * 0.03, d: D * 0.04, op: 'corte', role: 'hueco' });
    if (o.ring) out.push({ k: 'circle', x: 0, y: 0, d: D * 0.92, op: 'grabado', role: 'marco' });
    if (lay) {
      const availW = D * 0.74, availH = hasFam ? D * 0.5 : D * 0.7;
      let cell = Math.min(availW / lay.cols, availH / lay.rows, D * 0.12);
      const cy0 = hasFam ? -D * 0.07 : 0;
      const gx = -lay.cols * cell / 2, gy = cy0 - lay.rows * cell / 2, gap = cell * 0.06;
      for (const c of lay.cells) {
        const x = gx + c.x * cell, y = gy + c.y * cell, s = cell - gap, ls = cell * 0.62;
        out.push({ k: 'rect', x: x + gap / 2, y: y + gap / 2, w: s, h: s, r: cell * 0.08, op: o.tilesOp, role: 'ficha' });
        out.push({ k: 'text', x: x + cell / 2, y: y + cell / 2 + ls * 0.36, size: ls, str: c.ch, font: o.letterFont, op: 'grabado', center: true, role: 'ficha' });
        if (o.points) out.push({ k: 'text', x: x + cell * 0.8, y: y + cell * 0.9, size: cell * 0.2, str: String(TILE_POINTS[c.ch] || 1), font: o.letterFont, op: 'grabado', center: true, role: 'ficha' });
      }
    }
    if (hasFam) out.push({ k: 'text', x: 0, y: famY, size: D * 0.13, str: o.family.trim(), font: o.familyFont, op: 'grabado', center: true, role: 'texto' });
    if (hasYear) out.push({ k: 'text', x: 0, y: famY + D * 0.11, size: D * 0.065, str: String(o.year).trim(), font: o.letterFont, op: 'grabado', center: true, role: 'texto' });
    return out;
  }
  async function openCrosswordDialog() {
    const saved = (() => { try { return JSON.parse(localStorage.getItem('evergreen-love-studio:crucigrama') || '{}'); } catch (e) { return {}; } })();
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-label': 'Adorno crucigrama' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const names = h('textarea', { rows: '5', spellcheck: 'false', placeholder: 'Un nombre por línea' }, saved.names || 'Sarah\nJordan\nChris\nDavid');
    const family = h('input', { type: 'text', value: saved.family || 'Los Martínez' }), year = h('input', { type: 'text', value: saved.year || String(new Date().getFullYear()) });
    const width = h('input', { type: 'number', step: 'any', min: '30', value: saved.width || (isInch() ? '4.5' : '115') });
    const fontSel = id => { const e = h('select', {}, ...FONTS.map(f => h('option', { value: f.id }, f.name))); e.value = id; return e; };
    const famFont = fontSel(saved.familyFont || 'greatvibes'), letFont = fontSel(saved.letterFont || 'montserrat');
    const mkCheck = (on, label) => { const c = h('input', { type: 'checkbox' }); c.checked = on; return [c, h('label', { class: 'check' }, c, ' ' + label)]; };
    const [points, pointsL] = mkCheck(saved.points !== false, 'Mostrar los puntos de cada letra'), [loop, loopL] = mkCheck(saved.loop !== false, 'Agujero para colgar'), [ring, ringL] = mkCheck(saved.ring !== false, 'Marco grabado');
    const tilesSel = h('select', {}, h('option', { value: 'corte' }, 'Cortar cada ficha (se pegan sobre el aro)'), h('option', { value: 'grabado' }, 'Solo grabar el contorno de las fichas')); tilesSel.value = saved.tilesOp === 'grabado' ? 'grabado' : 'corte';
    const prev = h('div', { class: 'cw-preview' });
    const opts = () => ({ names: names.value, family: family.value, year: year.value, width: Math.max(30, (parseFloat(width.value) || 0) * unitMM), familyFont: famFont.value, letterFont: letFont.value, points: points.checked, loop: loop.checked, ring: ring.checked, tilesOp: tilesSel.value });
    const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const textX = (p, o) => p.x - (measureTextWidth(p.str, p.size, p.font) / 2);
    const refresh = () => {
      const o = opts(), parts = crosswordParts(o), R = o.width / 2, pad = R * 0.1;
      const col = { corte: 'var(--cut, #d33)', grabado: 'var(--engrave, #246)' };
      prev.innerHTML = `<svg viewBox="${-R - pad} ${-R * 1.2 - pad} ${o.width + 2 * pad} ${o.width * 1.1 + 2 * pad + R * 0.2}" width="100%" height="100%">` + parts.map(p => {
        if (p.k === 'circle') return `<circle cx="${p.x}" cy="${p.y}" r="${p.d / 2}" fill="none" stroke="${p.op === 'corte' ? '#d33' : '#999'}" stroke-width="${o.width / 250}"/>`;
        if (p.k === 'rect') return `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="${p.r}" fill="#fff" stroke="${p.op === 'corte' ? '#d33' : '#999'}" stroke-width="${o.width / 400}"/>`;
        return `<text x="${textX(p, o)}" y="${p.y}" font-size="${p.size}" style="font-family:${fontCss(p.font)}" fill="#222">${esc(p.str)}</text>`;
      }).join('') + '</svg>';
    };
    let tm = 0; const later = () => { clearTimeout(tm); tm = setTimeout(async () => { try { await Promise.all([loadFont(famFont.value), loadFont(letFont.value)]); } catch (e) { } refresh(); }, 120); };
    for (const el of [names, family, year, width, famFont, letFont, points, loop, ring, tilesSel]) el.addEventListener('input', later);
    const go = h('button', { class: 'primary' }, 'Crear el adorno');
    go.onclick = async () => {
      const o = opts();
      if (!crosswordLayout(o.names.split(/[\n,;]+/).map(cleanWord).filter(Boolean))) { msg('Escribe al menos un nombre.'); return; }
      try { localStorage.setItem('evergreen-love-studio:crucigrama', JSON.stringify({ names: names.value, family: family.value, year: year.value, width: width.value, familyFont: o.familyFont, letterFont: o.letterFont, points: o.points, loop: o.loop, ring: o.ring, tilesOp: o.tilesOp })); } catch (e) { }
      await Promise.all([loadFont(o.familyFont), loadFont(o.letterFont)]).catch(() => { });
      const parts = crosswordParts(o);
      const b = unionBox([...evalCache.values()].map(r => r.bbox));
      const ox = b ? b.x + b.w + 10 + o.width / 2 : o.width / 2, oy = b ? b.y + o.width / 2 + o.width * 0.05 : o.width / 2 + o.width * 0.05;
      const f = mm => fmt(mm / unitMM);
      const mk = p => {
        if (p.k === 'circle') return { id: uid(), type: 'circle', name: p.role === 'hueco' ? 'Agujero' : p.role === 'marco' ? 'Marco' : 'Aro', op: p.op, p: { x: f(ox + p.x), y: f(oy + p.y), d: f(p.d), rot: '0' } };
        if (p.k === 'rect') return { id: uid(), type: 'rect', name: 'Ficha', op: p.op, p: { x: f(ox + p.x), y: f(oy + p.y), w: f(p.w), h: f(p.h), r: f(p.r), rot: '0' } };
        return { id: uid(), type: 'text', name: p.str.length > 2 ? p.str : 'Letra', op: p.op, p: { texto: p.str, fuente: p.font, x: f(ox + textX(p, o)), y: f(oy + p.y), tam: f(p.size), rot: '0' } };
      };
      const grp = (name, kids, mode) => ({ id: uid(), type: 'group', name, op: kids[0].op, p: { mode, x: '0', y: '0', rot: '0' }, children: kids });
      const by = r => parts.filter(p => p.role === r).map(mk);
      const made = [];
      const aro = by('aro'), hueco = by('hueco');
      made.push(grp('Aro del adorno', aro, 'unir'), ...hueco, ...by('marco'));
      const fichas = by('ficha'); if (fichas.length) made.push(grp('Fichas del crucigrama', fichas, 'grupo'));
      made.push(...by('texto'));
      doc.shapes.push(...made);
      sel = new Set(made.map(s => s.id));
      close(); checkpoint(); fullRender(); fitView();
      msg('Adorno creado. Puedes cambiar los colores de cada parte, ver las piezas o exportar. Para otro nombre o año, vuelve a abrir «Adorno crucigrama» y bórrala antes.');
    };
    const row = (label, el) => h('label', { class: 'cw-row' }, h('span', {}, label), el);
    dialog.append(h('h2', {}, 'Adorno crucigrama'),
      h('p', { class: 'tip' }, 'Escribe los nombres de la familia: la app los cruza como en un crucigrama y le pone ficha a cada letra, con el apellido y el año debajo.'),
      h('div', { class: 'cw-grid' },
        h('div', { class: 'cw-form' }, row('Nombres', names), row('Apellido', family), row('Año', year), row(`Ancho (${unitLabel()})`, width), row('Letra del apellido', famFont), row('Letra de las fichas', letFont), row('Fichas', tilesSel), pointsL, loopL, ringL),
        prev),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
    try { await Promise.all([loadFont(famFont.value), loadFont(letFont.value)]); } catch (e) { }
    refresh();
  }
  $('#btnCrossword').onclick = e => { e.stopPropagation(); menu.hidden = true; openCrosswordDialog(); };

  /* ================= Marcadores para copas (nombre con clip) ================= */
  // Cada marcador: el nombre con una barra debajo que se dobla en U; el vidrio de la copa entra entre las dos barras
  function drinkTagShapes(o, ox, oy) {
    const f = mm => fmt(mm / unitMM), S = o.size, bt = Math.max(1.8, S * 0.14), g = o.glass, ofs = Math.max(0.5, S * 0.03);
    const names = o.names.split(/\n+/).map(n => n.trim()).filter(Boolean).slice(0, 40).map(n => o.upper ? n.toUpperCase() : n);
    const out = [];
    let x = 0, y = 0, rowH = 0;
    const barY = S * 0.62, H = barY + 2 * bt + g;
    for (const name of names) {
      // Clip curvo: una U con el doblez redondeado (el vidrio entra por la ranura entre las dos barras)
      const ribbon = (W, clip) => {                       // cinta con un rulo a la izquierda y una cola ondulada, como un garabato
        const r = (bt + g) / 2, cu = r + bt / 2, X0 = ox + x, Y0 = oy + y + barY + bt / 2, A = S * 0.28, c = [];
        c.push([X0 + W, Y0], [X0 + cu, Y0]);
        for (let i = 1; i <= 24; i++) { const a = -Math.PI / 2 - Math.PI * i / 24; c.push([X0 + cu + r * Math.cos(a), Y0 + r + r * Math.sin(a)]); }
        const L = clip - cu, n = 40;
        for (let i = 1; i <= n; i++) { const t = i / n; c.push([X0 + cu + L * t, Y0 + 2 * r - A * Math.sin(t * Math.PI * 1.5) * t * 0.9 - A * 0.0]); }
        const nrm = i => { const a = c[Math.max(0, i - 1)], b = c[Math.min(c.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; };
        const left = c.map((q, i) => { const m = nrm(i); return [q[0] + m[0] * bt / 2, q[1] + m[1] * bt / 2]; }), right = c.map((q, i) => { const m = nrm(i); return [q[0] - m[0] * bt / 2, q[1] - m[1] * bt / 2]; });
        const cap = (q, m, sgn) => { const t = [m[1], -m[0]], pts = []; for (let i = 1; i < 8; i++) { const a = Math.PI * i / 8; pts.push([q[0] + sgn * (m[0] * Math.cos(a) * bt / 2 + t[0] * Math.sin(a) * bt / 2), q[1] + sgn * (m[1] * Math.cos(a) * bt / 2 + t[1] * Math.sin(a) * bt / 2)]); } return pts; };
        const e = c.length - 1, ne = nrm(e);
        return [...left, ...cap(c[e], ne, 1), ...right.reverse()];
      };
      const clipU = (W, clip) => {
        const Ro = bt + g / 2, Ri = g / 2, cu = Ro, X0 = ox + x, Y0 = oy + y + barY, pts = [[X0 + W, Y0], [X0 + cu, Y0]];
        for (let i = 1; i <= 20; i++) { const a = -Math.PI / 2 - Math.PI * i / 20; pts.push([X0 + cu + Ro * Math.cos(a), Y0 + Ro + Ro * Math.sin(a)]); }
        pts.push([X0 + clip, Y0 + 2 * Ro], [X0 + clip, Y0 + 2 * Ro - bt], [X0 + cu, Y0 + 2 * Ro - bt]);
        for (let i = 1; i <= 20; i++) { const a = Math.PI / 2 + Math.PI * i / 20; pts.push([X0 + cu + Ri * Math.cos(a), Y0 + Ro + Ri * Math.sin(a)]); }
        pts.push([X0 + W, Y0 + bt]);
        return pts;
      };
      const nw = measureTextWidth(name, S, o.font), W = bt + nw + bt, clip = Math.min(Math.max(nw * 0.7, S * 1.5), W);
      if (x > 0 && x + W > o.rowW) { x = 0; y += rowH + 6; rowH = 0; }
      const mkRect = (rx, ry, w, h) => ({ id: uid(), type: 'rect', name: 'Barra', op: 'corte', p: { x: f(ox + x + rx), y: f(oy + y + ry), w: f(w), h: f(h), r: f(Math.min(bt / 2, h / 2)), rot: '0' } });
      const txt = { id: uid(), type: 'text', name: name, op: 'corte', p: { texto: name, fuente: o.font, x: f(ox + x + bt), y: f(oy + y + S * 0.74), tam: f(S), rot: '0' } };
      out.push({ id: uid(), type: 'group', name: 'Marcador ' + name, op: 'corte', p: { mode: 'unir', x: '0', y: '0', rot: '0', off: f(ofs) },
        children: o.clip === 'ondulado' ? [txt, importObject('Clip', [{ closed: true, op: 'corte', pts: ribbon(W, clip) }], [])] : o.clip === 'curvo' ? [txt, importObject('Clip', [{ closed: true, op: 'corte', pts: clipU(W, clip) }], [])] : [txt, mkRect(0, barY, W, bt), mkRect(0, barY, bt, 2 * bt + g), mkRect(0, barY + bt + g, clip, bt)] });
      if (o.score) out.push({ id: uid(), type: 'text', name: 'Score ' + name, op: 'marcado', p: { ...txt.p, texto: name } });
      x += W + 6; rowH = Math.max(rowH, H + (o.clip === 'ondulado' ? S * 0.3 : 0));
    }
    return out;
  }
  async function openDrinkTagDialog() {
    const saved = (() => { try { return JSON.parse(localStorage.getItem('evergreen-love-studio:marcadores') || '{}'); } catch (e) { return {}; } })();
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-label': 'Marcadores para copas' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const names = h('textarea', { rows: '7', spellcheck: 'false', placeholder: 'Un nombre por línea' }, saved.names || 'Jake\nHenry\nQuincy\nSusie\nStephanie\nAmanda\nYves');
    const size = h('input', { type: 'number', step: 'any', min: '5', value: saved.size || (isInch() ? '0.6' : '15') });
    const glass = h('input', { type: 'number', step: 'any', min: '0.5', value: saved.glass || (isInch() ? '0.12' : '3') });
    const rowW = h('input', { type: 'number', step: 'any', min: '40', value: saved.rowW || (isInch() ? '8' : '200') });
    const font = h('select', {}, ...FONTS.map(f => h('option', { value: f.id }, f.name))); font.value = saved.font || 'bebas';
    const up = h('input', { type: 'checkbox' }); up.checked = saved.upper !== false;
    const clipSel = h('select', {}, h('option', { value: 'ondulado' }, 'Ondulado (rulo y cola curva)'), h('option', { value: 'curvo' }, 'Curvo (U redondeada)'), h('option', { value: 'recto' }, 'Recto (esquinas cuadradas)')); clipSel.value = saved.clip || 'ondulado';
    const score = h('input', { type: 'checkbox' }); score.checked = saved.score !== false;
    const prev = h('div', { class: 'cw-preview dm-preview' });
    const opts = () => ({ names: names.value, size: Math.max(5, (parseFloat(size.value) || 0) * unitMM), glass: Math.max(0.5, (parseFloat(glass.value) || 0) * unitMM), rowW: Math.max(40, (parseFloat(rowW.value) || 0) * unitMM), font: font.value, upper: up.checked, clip: clipSel.value, score: score.checked });
    const refresh = () => {
      const before = new Set(Object.keys(doc.assets || {})), shapes = drinkTagShapes(opts(), 0, 0), paths = [], marks = [];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const s of shapes) {
        const r = evalShape(s); if (!r || !r.bbox) continue;
        x0 = Math.min(x0, r.bbox.x); y0 = Math.min(y0, r.bbox.y); x1 = Math.max(x1, r.bbox.x + r.bbox.w); y1 = Math.max(y1, r.bbox.y + r.bbox.h);
        for (const it of r.items) for (const p of it.polys) if (p.closed) (it.op === 'marcado' ? marks : paths).push('M' + p.pts.map(q => q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join('L') + 'Z');
      }
      for (const k of Object.keys(doc.assets || {})) if (!before.has(k)) delete doc.assets[k];
      if (!paths.length) { prev.textContent = 'Escribe al menos un nombre.'; return; }
      const pad = 4, w = x1 - x0;
      prev.innerHTML = `<svg viewBox="${x0 - pad} ${y0 - pad} ${w + 2 * pad} ${y1 - y0 + 2 * pad}" width="100%"><path d="${paths.join('')}" fill="#fff" fill-rule="evenodd" stroke="#d33" stroke-width="${Math.max(0.3, w / 400)}"/><path d="${marks.join('')}" fill="none" stroke="#36c" stroke-width="${Math.max(0.2, w / 700)}"/></svg>`;
    };
    let tm = 0; const later = () => { clearTimeout(tm); tm = setTimeout(async () => { try { await loadFont(font.value); } catch (e) { } refresh(); }, 150); };
    for (const el of [names, size, glass, rowW, font, up, clipSel, score]) el.addEventListener('input', later);
    const go = h('button', { class: 'primary' }, 'Crear los marcadores');
    go.onclick = async () => {
      const o = opts();
      try { await loadFont(o.font); } catch (e) { }
      try { localStorage.setItem('evergreen-love-studio:marcadores', JSON.stringify({ names: names.value, size: size.value, glass: glass.value, rowW: rowW.value, font: o.font, upper: o.upper, clip: o.clip, score: o.score })); } catch (e) { }
      const b = unionBox([...evalCache.values()].map(r => r.bbox));
      const made = drinkTagShapes(o, b ? b.x + b.w + 10 : 0, b ? b.y : 0);
      if (!made.length) { msg('Escribe al menos un nombre.'); return; }
      doc.shapes.push(...made); sel = new Set(made.map(s => s.id));
      close(); checkpoint(); fullRender(); fitView();
      msg(`${made.length} marcador(es) creados. Para otra lista, bórralos y vuelve a abrir «Marcadores para copas».`);
    };
    const row = (label, el) => h('label', { class: 'cw-row' }, h('span', {}, label), el);
    dialog.append(h('h2', {}, 'Marcadores para copas'),
      h('p', { class: 'tip' }, 'Cada nombre queda como una sola pieza con un clip debajo: el borde de la copa entra entre las dos barras.'),
      h('div', { class: 'cw-grid' },
        h('div', { class: 'cw-form' }, row('Nombres (uno por línea)', names), row('Tipografía', font), row('Forma del clip', clipSel), row(`Alto de las letras (${unitLabel()})`, size), row(`Grosor del vidrio (${unitLabel()})`, glass), row(`Ancho de la fila (${unitLabel()})`, rowW), h('label', { class: 'check' }, up, ' Todo en mayúsculas'), h('label', { class: 'check' }, score, ' Score: marcar el contorno de las letras para que se distingan')),
        prev),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
    try { await loadFont(font.value); } catch (e) { }
    refresh();
  }
  $('#btnDrinkTags').onclick = e => { e.stopPropagation(); menu.hidden = true; openDrinkTagDialog(); };

  /* ================= Rompecabezas de nombre ================= */
  // Geometría en mm con la esquina del tablero en (0,0): tablero con el hueco de cada letra, fondo con agujeros para empujar, y las letras sueltas
  function namePuzzleGeometry(o, name) {
    const S = o.size, tmp = { id: 'pz-tmp', type: 'text', name: '', op: 'corte', p: { texto: name, fuente: o.font, x: '0', y: '0', tam: fmt(S / unitMM), rot: '0' } };
    const r = evalShape(tmp);
    const polys = r ? r.items.flatMap(it => it.polys).filter(p => p.closed && p.pts.length >= 3) : [];
    if (!polys.length || !r.bbox) return null;
    const bb = r.bbox, m = o.margin, dx = m - bb.x, dy = m - bb.y, W = bb.w + 2 * m, H = bb.h + 2 * m;
    const mv = (pl, ex = 0, ey = 0) => ({ closed: true, pts: pl.pts.map(([x, y]) => [x + dx + ex, y + dy + ey]) });
    const box = pl => { const xs = pl.pts.map(p => p[0]), ys = pl.pts.map(p => p[1]); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; };
    const area = pl => { const b = box(pl); return (b.x1 - b.x0) * (b.y1 - b.y0); };
    const inside = (pt, pl) => { let c = false; const p = pl.pts; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > pt[1]) !== (p[j][1] > pt[1]) && pt[0] < (p[j][0] - p[i][0]) * (pt[1] - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; };
    const letters = splitPieces(polys).map(pcs => {
      const outer = pcs.reduce((a, c) => area(c) > area(a) ? c : a, pcs[0]), b = box(outer), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      let best = null;
      for (let i = 0; i <= 14; i++) for (let j = 0; j <= 14; j++) {
        const pt = [b.x0 + (b.x1 - b.x0) * i / 14, b.y0 + (b.y1 - b.y0) * j / 14];
        if (pcs.filter(pl => inside(pt, pl)).length % 2 !== 1) continue;
        const d = Math.hypot(pt[0] - cx, pt[1] - cy); if (!best || d < best.d) best = { d, pt };
      }
      const ymin = Math.min(...outer.pts.map(q => q[1])), top = outer.pts.filter(q => q[1] < ymin + (b.y1 - b.y0) * 0.03);
      return { outer, pcs, hole: best ? best.pt : [cx, cy], x: cx, top: [top.reduce((a, q) => a + q[0], 0) / top.length, ymin] };
    }).sort((a, c) => a.x - c.x);
    const gap = o.gap, push = Math.min(o.push, S * 0.3);
    return { W, H, gap, push, bb, mv, letters, dx, dy };
  }
  function namePuzzleShapes(o, ox, oy) {
    const f = mm => fmt(mm / unitMM), out = [];
    let y = oy;
    for (const name of o.names.split(/\n+/).map(n => n.trim()).filter(Boolean).slice(0, 8).map(n => o.upper ? n.toUpperCase() : n)) {
      const g = namePuzzleGeometry(o, name); if (!g) continue;
      const rect = (nm, yy) => ({ id: uid(), type: 'rect', name: nm, op: 'corte', p: { x: f(ox), y: f(yy), w: f(g.W), h: f(g.H), r: f(Math.min(10, g.H / 6)), rot: '0' } });
      const cav = g.letters.map(l => importObject('Hueco ' + name, [{ ...g.mv(l.outer, ox, y), op: 'corte' }], []));
      // Muesca redonda en el borde de arriba de cada letra: con el dedo se levanta la pieza para sacarla o ponerla
      const notch = o.notch ? g.letters.map(l => ({ id: uid(), type: 'circle', name: 'Muesca', op: 'corte', p: { x: f(ox + l.top[0] + g.dx), y: f(y + l.top[1] + g.dy - g.push * 0.1), d: f(g.push), rot: '0' } })) : [];
      const cavG = { id: uid(), type: 'group', name: 'Huecos de las letras', op: 'corte', p: { mode: 'unir', x: '0', y: '0', rot: '0', off: f(o.clear) }, children: [...cav, ...notch] };
      out.push({ id: uid(), type: 'group', name: 'Tablero: ' + name, op: 'corte', p: { mode: 'restar', x: '0', y: '0', rot: '0' }, children: [rect('Tablero', y), cavG] });
      if (o.back) {
        const by = y + g.H + g.gap;
        const holes = g.letters.map(l => ({ id: uid(), type: 'circle', name: 'Agujero', op: 'corte', p: { x: f(ox + l.hole[0] + g.dx), y: f(by + l.hole[1] + g.dy), d: f(g.push), rot: '0' } }));
        out.push({ id: uid(), type: 'group', name: 'Fondo: ' + name, op: 'corte', p: { mode: 'restar', x: '0', y: '0', rot: '0' }, children: [rect('Fondo', by), ...holes] });
        // Contorno marcado de cada letra sobre el fondo: así se ve en qué letra cae cada agujero para empujarla
        if (o.guide) g.letters.forEach(l => out.push(importObject('Guía de letra', [{ ...g.mv(l.outer, ox, by), op: 'marcado' }], [])));
        y = by;
      }
      const ly = y + g.H + g.gap;
      g.letters.forEach((l, i) => out.push(importObject('Letra ' + (i + 1) + ' de ' + name, l.pcs.map(pl => ({ ...g.mv(pl, ox, ly), op: 'corte' })), [])));
      y = ly + g.H + g.gap * 2;
    }
    return out;
  }
  async function openNamePuzzleDialog() {
    const saved = (() => { try { return JSON.parse(localStorage.getItem('evergreen-love-studio:rompecabezas2') || '{}'); } catch (e) { return {}; } })();
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-label': 'Rompecabezas de nombre' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const names = h('textarea', { rows: '3', spellcheck: 'false', placeholder: 'Un nombre por línea' }, saved.names || 'Elijah');
    const num = (v, d) => h('input', { type: 'number', step: 'any', min: '0', value: saved[v + 'Mm'] ? fmt(saved[v + 'Mm'] / unitMM, 3) : (isInch() ? fmt(d / 25.4, 3) : String(d)) });   // lo guardado va en mm, así no se descuadra al cambiar de unidad
    const size = num('size', 50), margin = num('margin', 10), clear = num('clear', 0.15), push = num('push', 8);
    const font = h('select', {}, ...FONTS.map(f => h('option', { value: f.id }, f.name))); font.value = saved.font || 'fredoka';
    const mkCheck = (on, label) => { const c = h('input', { type: 'checkbox' }); c.checked = on; return [c, h('label', { class: 'check' }, c, ' ' + label)]; };
    const [notch, notchL] = mkCheck(saved.notch !== false, 'Muescas redondas arriba de cada letra para levantarla'), [guide, guideL] = mkCheck(saved.guide !== false, 'Marcar en el fondo dónde va cada letra (para ubicar los agujeros)'), [up, upL] = mkCheck(saved.upper !== false, 'Todo en mayúsculas'), [back, backL] = mkCheck(saved.back === true, 'Agregar un fondo con agujeros para empujar las letras por detrás (opcional)');
    const prev = h('div', { class: 'cw-preview dm-preview' });
    const opts = () => ({ names: names.value, size: Math.max(10, (parseFloat(size.value) || 0) * unitMM), margin: Math.max(2, (parseFloat(margin.value) || 0) * unitMM), clear: Math.max(0, (parseFloat(clear.value) || 0) * unitMM), push: Math.max(3, (parseFloat(push.value) || 0) * unitMM), guide: guide.checked, notch: notch.checked, gap: 6, font: font.value, upper: up.checked, back: back.checked });
    const refresh = () => {
      const o = opts(), first = o.names.split(/\n+/).map(n => n.trim()).filter(Boolean)[0];
      const g = first && namePuzzleGeometry(o, o.upper ? first.toUpperCase() : first);
      if (!g) { prev.textContent = 'Escribe un nombre.'; return; }
      const d = pl => 'M' + pl.pts.map(q => q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join('L') + 'Z', rows = o.back ? 3 : 2, st = g.H + g.gap, sw = Math.max(0.3, g.W / 500);
      const rect = yy => `<rect x="0" y="${yy}" width="${g.W}" height="${g.H}" rx="${Math.min(10, g.H / 6)}" fill="#fff" stroke="#d33" stroke-width="${sw}"/>`;
      let s = rect(0) + `<path d="${g.letters.map(l => d(g.mv(l.outer))).join('')}" fill="#ddd" stroke="#d33" stroke-width="${sw}"/>` + (o.notch ? g.letters.map(l => `<circle cx="${l.top[0] + g.dx}" cy="${l.top[1] + g.dy - g.push * 0.1}" r="${g.push / 2}" fill="#ddd" stroke="#d33" stroke-width="${sw}"/>`).join('') : '');
      if (o.back) s += rect(st) + (o.guide ? `<path d="${g.letters.map(l => d(g.mv(l.outer, 0, st))).join('')}" fill="#eef3ff" stroke="#36c" stroke-width="${sw}" stroke-dasharray="${sw * 4} ${sw * 3}"/>` : '') + g.letters.map(l => `<circle cx="${l.hole[0] + g.dx}" cy="${l.hole[1] + g.dy + st}" r="${g.push / 2}" fill="#ddd" stroke="#d33" stroke-width="${sw}"/>`).join('');
      s += `<path d="${g.letters.flatMap(l => l.pcs.map(pl => d(g.mv(pl, 0, (rows - 1) * st)))).join('')}" fill="#fff" fill-rule="evenodd" stroke="#d33" stroke-width="${sw}"/>`;
      prev.innerHTML = `<svg viewBox="-2 -2 ${g.W + 4} ${rows * st + 2}" width="100%">${s}</svg>`;
    };
    let tm = 0; const later = () => { clearTimeout(tm); tm = setTimeout(async () => { try { await loadFont(font.value); } catch (e) { } refresh(); }, 150); };
    for (const el of [names, size, margin, clear, push, font, up, back, guide, notch]) el.addEventListener('input', later);
    const go = h('button', { class: 'primary' }, 'Crear el rompecabezas');
    go.onclick = async () => {
      const o = opts();
      try { await loadFont(o.font); } catch (e) { }
      try { localStorage.setItem('evergreen-love-studio:rompecabezas2', JSON.stringify({ names: names.value, sizeMm: o.size, marginMm: o.margin, clearMm: o.clear, pushMm: o.push, font: o.font, upper: o.upper, back: o.back, guide: o.guide, notch: o.notch })); } catch (e) { }
      evaluateParams(); evaluateAll();
      const b = unionBox([...evalCache.values()].map(r => r.bbox));
      const made = namePuzzleShapes(o, b ? b.x + b.w + 10 : 0, b ? b.y : 0);
      if (!made.length) { msg('Escribe al menos un nombre.'); return; }
      doc.shapes.push(...made); sel = new Set(made.map(s => s.id));
      close(); checkpoint(); fullRender(); fitView();
      msg('Rompecabezas creado: el tablero con los huecos, el fondo y las letras sueltas. Pinta cada letra de un color en «Color» para verlo.');
    };
    const row = (label, el) => h('label', { class: 'cw-row' }, h('span', {}, label), el);
    dialog.append(h('h2', {}, 'Rompecabezas de nombre'),
      h('p', { class: 'tip' }, 'Un tablero con el hueco de cada letra, un fondo, y las letras sueltas que encajan. Cada letra se pinta de un color distinto.'),
      h('div', { class: 'cw-grid' },
        h('div', { class: 'cw-form' }, row('Nombre (uno por línea)', names), row('Tipografía (mejor gruesa)', font), row(`Alto de las letras (${unitLabel()})`, size), row(`Margen del tablero (${unitLabel()})`, margin), row(`Holgura de los huecos (${unitLabel()})`, clear), row(`Agujero para empujar (${unitLabel()})`, push), upL, notchL, backL, guideL),
        prev),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
    try { await loadFont(font.value); } catch (e) { }
    refresh();
  }
  $('#btnNamePuzzle').onclick = e => { e.stopPropagation(); menu.hidden = true; openNamePuzzleDialog(); };

  /* ================= Adorno agitable de bebé ================= */
  // Cuatro capas (borde, tapa transparente con el nombre, espaciador y fondo) más las fichitas con los datos del nacimiento, copos y lazo opcional
  function shakerShapes(o, ox, oy) {
    const f = mm => fmt(mm / unitMM), D = o.d, out = [];
    const circ = (nm, x, y, d, op = 'corte') => ({ id: uid(), type: 'circle', name: nm, op, p: { x: f(ox + x), y: f(oy + y), d: f(d), rot: '0' } });
    const grp = (nm, mode, kids, extra = {}) => ({ id: uid(), type: 'group', name: nm, op: kids[0].op, p: { mode, x: '0', y: '0', rot: '0', ...extra }, children: kids });
    const text = (str, x, y, size, font, op = 'grabado') => ({ id: uid(), type: 'text', name: str, op, p: { texto: str, fuente: font, x: f(ox + x - measureTextWidth(str, size, font) / 2), y: f(oy + y), tam: f(size), rot: '0' } });
    const loopD = D * 0.16, loopY = -D / 2 - loopD * 0.2;
    const layer = (nm, cx, cy, inner) => {
      const kids = [grp('Contorno', 'unir', [circ('Disco', cx, cy, D), circ('Argolla', cx, cy + loopY, loopD)]), circ('Agujero', cx, cy + loopY, loopD * 0.4)];
      if (inner) kids.push(circ('Hueco', cx, cy, D * 0.8));
      return grp(nm, 'restar', kids);
    };
    const gap = D * 0.22, X = [0, D + gap], Y = [D * 0.12, D * 1.22 + gap];
    out.push(layer('Borde frontal', X[0] + D / 2, Y[0] + D / 2, true), layer('Tapa transparente', X[1] + D / 2, Y[0] + D / 2, false), layer('Espaciador', X[0] + D / 2, Y[1] + D / 2, true), layer('Fondo', X[1] + D / 2, Y[1] + D / 2, false));
    const lines = o.name.split(/\n+/).map(s => s.trim()).filter(Boolean).slice(0, 3), ns = D * (lines.length > 2 ? 0.11 : 0.15), ncx = X[1] + D / 2, ncy = Y[0] + D / 2;
    lines.forEach((l, i) => out.push(text(l, ncx, ncy + (i - (lines.length - 1) / 2) * ns * 1.15 + ns * 0.3, ns, o.nameFont)));
    // Fichitas con los datos
    const cx0 = 2 * D + 2 * gap, tile = (nm, w, h, x, y, ls) => {
      out.push({ id: uid(), type: 'rect', name: nm, op: 'corte', p: { x: f(ox + x), y: f(oy + y), w: f(w), h: f(h), r: f(Math.min(w, h) * 0.18), rot: '0' } });
      const tot = ls.reduce((a, l) => a + l[1] * 1.2, 0); let yy = y + (h - tot) / 2;
      for (const [str, size] of ls) { yy += size * 1.2; out.push(text(str, x + w / 2, yy - size * 0.2, size, o.tileFont)); }
    };
    const dateLines = [[o.month, D * 0.06], [o.day, D * 0.16], [o.year, D * 0.05]].filter(l => String(l[0]).trim());
    const wl = o.weight.split(/\n+/).map(s => s.trim()).filter(Boolean);
    let ty = 0;
    if (dateLines.length) { tile('Fecha', D * 0.34, D * 0.34, cx0, ty, dateLines); ty += D * 0.34 + D * 0.06; }
    if (wl.length) { tile('Peso', D * 0.34, D * 0.1 + wl.length * D * 0.07, cx0, ty, wl.map(s => [s, D * 0.06])); ty += D * 0.1 + wl.length * D * 0.07 + D * 0.06; }
    if (o.length.trim()) { tile('Largo', D * 0.4, D * 0.16, cx0, ty, [[o.length.trim(), D * 0.075]]); ty += D * 0.22; }
    if (o.time.trim()) { tile('Hora', D * 0.34, D * 0.18, cx0, ty, [[o.time.trim(), D * 0.09]]); ty += D * 0.24; }
    for (let i = 0; i < 5; i++) out.push({ id: uid(), type: 'polygon', name: 'Copo', op: 'corte', p: { x: f(ox + cx0 + D * 0.5 + (i % 2) * D * 0.16), y: f(oy + D * 0.08 + i * D * 0.17), d: f(D * 0.14), n: '6', forma: 'estrella', profEst: '38', rot: '0' } });
    if (o.bow) {
      const bx = X[0] + D / 2, by = Y[1] + D + gap * 0.9 + D * 0.15, w = D * 0.42, hh = D * 0.24;
      const wing = s => [[0, 0], [s * w * 0.95, -hh * 0.5], [s * w, -hh * 0.2], [s * w, hh * 0.2], [s * w * 0.95, hh * 0.5]].map(([x, y]) => [ox + bx + x, oy + by + y]);
      const mk = (nm, pts) => importObject(nm, [{ closed: true, op: 'corte', pts }], []);
      out.push(grp('Lazo', 'unir', [mk('Ala izquierda', wing(-1)), mk('Ala derecha', wing(1)), circ('Nudo', bx, by, D * 0.13)]));
    }
    return out;
  }
  async function openShakerDialog() {
    const saved = (() => { try { return JSON.parse(localStorage.getItem('evergreen-love-studio:agitable') || '{}'); } catch (e) { return {}; } })();
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-label': 'Adorno agitable de bebé' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const inp = (k, d) => h('input', { type: 'text', value: saved[k] !== undefined ? saved[k] : d });
    const ta = (k, d, r) => h('textarea', { rows: String(r), spellcheck: 'false' }, saved[k] !== undefined ? saved[k] : d);
    const name = ta('name', 'Georgia\nQuinn', 2), month = inp('month', 'August'), day = inp('day', '7'), year = inp('year', '2018'), weight = ta('weight', '6 lbs\n6 oz', 2), length = inp('length', '19.7 in'), time = inp('time', '2:42');
    const dia = h('input', { type: 'number', step: 'any', min: '30', value: saved.d || (isInch() ? '3.5' : '90') });
    const fsel = (k, d) => { const e = h('select', {}, ...FONTS.map(x => h('option', { value: x.id }, x.name))); e.value = saved[k] || d; return e; };
    const nameFont = fsel('nameFont', 'greatvibes'), tileFont = fsel('tileFont', 'montserrat');
    const bow = h('input', { type: 'checkbox' }); bow.checked = saved.bow !== false;
    const prev = h('div', { class: 'cw-preview dm-preview' });
    const opts = () => ({ name: name.value, month: month.value, day: day.value, year: year.value, weight: weight.value, length: length.value, time: time.value, d: Math.max(30, (parseFloat(dia.value) || 0) * unitMM), nameFont: nameFont.value, tileFont: tileFont.value, bow: bow.checked });
    const refresh = () => {
      const before = new Set(Object.keys(doc.assets || {})), shapes = shakerShapes(opts(), 0, 0), paths = [];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const s of shapes) {
        const r = evalShape(s); if (!r || !r.bbox) continue;
        x0 = Math.min(x0, r.bbox.x); y0 = Math.min(y0, r.bbox.y); x1 = Math.max(x1, r.bbox.x + r.bbox.w); y1 = Math.max(y1, r.bbox.y + r.bbox.h);
        for (const it of r.items) for (const p of it.polys) if (p.closed) paths.push('M' + p.pts.map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L') + 'Z');
      }
      for (const k of Object.keys(doc.assets || {})) if (!before.has(k)) delete doc.assets[k];
      const w = x1 - x0;
      prev.innerHTML = `<svg viewBox="${x0 - 3} ${y0 - 3} ${w + 6} ${y1 - y0 + 6}" width="100%"><path d="${paths.join('')}" fill="#fff" fill-rule="evenodd" stroke="#d33" stroke-width="${Math.max(0.3, w / 500)}"/></svg>`;
    };
    let tm = 0; const later = () => { clearTimeout(tm); tm = setTimeout(async () => { try { await Promise.all([loadFont(nameFont.value), loadFont(tileFont.value)]); } catch (e) { } refresh(); }, 200); };
    for (const el of [name, month, day, year, weight, length, time, dia, nameFont, tileFont, bow]) el.addEventListener('input', later);
    const go = h('button', { class: 'primary' }, 'Crear el adorno');
    go.onclick = async () => {
      const o = opts();
      try { await Promise.all([loadFont(o.nameFont), loadFont(o.tileFont)]); } catch (e) { }
      try { localStorage.setItem('evergreen-love-studio:agitable', JSON.stringify({ name: name.value, month: month.value, day: day.value, year: year.value, weight: weight.value, length: length.value, time: time.value, d: dia.value, nameFont: o.nameFont, tileFont: o.tileFont, bow: o.bow })); } catch (e) { }
      evaluateParams(); evaluateAll();
      const b = unionBox([...evalCache.values()].map(r => r.bbox));
      const made = shakerShapes(o, b ? b.x + b.w + 10 : 0, b ? b.y : 0);
      doc.shapes.push(...made); sel = new Set(made.map(s => s.id));
      close(); checkpoint(); fullRender(); fitView();
      msg('Adorno agitable creado: 4 capas (borde, tapa con el nombre, espaciador y fondo), las fichitas y los copos. Las fichitas van dentro del espacio entre la tapa y el fondo.');
    };
    const row = (label, el) => h('label', { class: 'cw-row' }, h('span', {}, label), el);
    dialog.append(h('h2', {}, 'Adorno agitable de bebé'),
      h('p', { class: 'tip' }, 'Cuatro capas que se pegan: borde, tapa transparente con el nombre grabado, espaciador y fondo. Dentro van las fichitas con los datos del nacimiento.'),
      h('div', { class: 'cw-grid' },
        h('div', { class: 'cw-form' }, row('Nombre (hasta 3 líneas)', name), row('Mes', month), row('Día', day), row('Año', year), row('Peso (una línea por dato)', weight), row('Largo', length), row('Hora', time), row(`Diámetro (${unitLabel()})`, dia), row('Letra del nombre', nameFont), row('Letra de las fichitas', tileFont), h('label', { class: 'check' }, bow, ' Lazo decorativo')),
        prev),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
    try { await Promise.all([loadFont(nameFont.value), loadFont(tileFont.value)]); } catch (e) { }
    refresh();
  }
  $('#btnShaker').onclick = e => { e.stopPropagation(); menu.hidden = true; openShakerDialog(); };

  /* ================= Letrero arco con códigos QR ================= */
  // Contorno de un arco (rectángulo con la parte de arriba en medio círculo) con una lengüeta abajo que entra en la base
  function archPoly(x0, y0, w, h, tabW, tabH) {
    const cx = x0 + w / 2, cy = y0 + w / 2, r = w / 2, pts = [[x0, y0 + h], [x0, cy]];
    for (let i = 1; i <= 60; i++) { const a = Math.PI + Math.PI * i / 60; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    pts.push([x0 + w, y0 + h], [cx + tabW / 2, y0 + h], [cx + tabW / 2, y0 + h + tabH], [cx - tabW / 2, y0 + h + tabH], [cx - tabW / 2, y0 + h]);
    return pts;
  }
  // Cuadritos del QR unidos por filas para que haya menos trazos
  function qrPolys(url, x0, y0, size) {
    if (typeof qrcode !== 'function') return [];
    const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
    const n = qr.getModuleCount(), cs = size / n, polys = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      let e = c; while (e + 1 < n && qr.isDark(r, e + 1)) e++;
      const x = x0 + c * cs, y = y0 + r * cs, x1 = x0 + (e + 1) * cs, y1 = y + cs;
      polys.push({ closed: true, op: 'grabado', pts: [[x, y], [x1, y], [x1, y1], [x, y1]] });
      c = e;
    }
    return polys;
  }
  function qrSignShapes(o, ox, oy) {
    const f = mm => fmt(mm / unitMM), W = o.w, t = o.t, m = W * 0.12, Ph = W * 1.22, Wb = W + 2 * m, Hb = Ph + m, tabW = W * 0.4, tabH = W * 0.08, gap = W * 0.12, out = [];
    const text = (str, cx, y, size, font, extra = {}) => ({ id: uid(), type: 'text', name: str, op: 'grabado', p: { texto: str, fuente: font, x: f(cx - measureTextWidth(str, size, font) / 2), y: f(y), tam: f(size), rot: '0', ...extra } });
    // Arco trasero con el texto curvo en la franja de arriba
    const back = [importObject('Arco trasero', [{ closed: true, op: 'corte', pts: archPoly(ox, oy, Wb, Hb, tabW, tabH) }], [])];
    if (o.side.trim()) {
      const R = Wb / 2 - m * 0.72, sz = m * 0.7, str = o.side.trim();
      back.push(text(str, ox + Wb / 2, oy + Wb / 2 - R, sz, o.font2, { curva: 'arriba', radioC: f(R) }));
    }
    out.push({ id: uid(), type: 'group', name: 'Arco trasero', op: 'corte', p: { mode: 'grupo', x: '0', y: '0', rot: '0' }, children: back });
    // Panel frontal (queda centrado sobre el arco trasero, con la lengüeta abajo)
    const px = ox + Wb + gap, py = oy;
    const front = [importObject('Panel frontal', [{ closed: true, op: 'corte', pts: archPoly(px, py, W, Ph, tabW, tabH) }], [])];
    if (o.title.trim()) front.push(text(o.title.trim(), px + W / 2, py + W * 0.5, W * 0.12, o.font1));
    const qrs = o.qrs.filter(q => q.url.trim()).slice(0, 3), n = qrs.length;
    if (n) {
      const g2 = W * 0.05, q = Math.min(W * 0.28, (W * 0.86 - g2 * (n - 1)) / n), total = n * q + (n - 1) * g2, qy = py + W * 0.74;
      qrs.forEach((c, i) => {
        const qx = px + (W - total) / 2 + i * (q + g2), fm = q * 0.07;
        if (c.label.trim()) front.push(text(c.label.trim(), qx + q / 2, qy - fm - W * 0.025, W * 0.05, o.font2));
        front.push({ id: uid(), type: 'rect', name: 'Marco QR', op: 'marcado', p: { x: f(qx - fm), y: f(qy - fm), w: f(q + 2 * fm), h: f(q + 2 * fm), r: f(q * 0.06), rot: '0' } });
        const polys = qrPolys(c.url.trim(), qx, qy, q);
        if (polys.length) front.push(importObject('QR ' + (c.label.trim() || (i + 1)), polys, []));
      });
    }
    if (o.sub.trim()) front.push(text(o.sub.trim(), px + W / 2, py + Ph - W * 0.06, W * 0.055, o.font2));
    out.push({ id: uid(), type: 'group', name: 'Panel frontal con QR', op: 'corte', p: { mode: 'grupo', x: '0', y: '0', rot: '0' }, children: front });
    // Base: un rectángulo con la ranura donde entran las dos lengüetas
    const fy = oy + Hb + tabH + gap, FD = W * 0.28, sw = 2 * t, sl = tabW + 0.2;
    out.push({ id: uid(), type: 'group', name: 'Base', op: 'corte', p: { mode: 'restar', x: '0', y: '0', rot: '0' }, children: [
      { id: uid(), type: 'rect', name: 'Base', op: 'corte', p: { x: f(ox), y: f(fy), w: f(Wb), h: f(FD), r: f(Math.min(6, FD / 6)), rot: '0' } },
      { id: uid(), type: 'rect', name: 'Ranura', op: 'corte', p: { x: f(ox + Wb / 2 - sl / 2), y: f(fy + FD / 2 - sw / 2), w: f(sl), h: f(sw), r: '0', rot: '0' } }] });
    return out;
  }
  async function openQrSignDialog() {
    const saved = (() => { try { return JSON.parse(localStorage.getItem('evergreen-love-studio:letrero-qr') || '{}'); } catch (e) { return {}; } })();
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-label': 'Letrero con códigos QR' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const inp = (k, d, ph) => h('input', { type: 'text', value: saved[k] !== undefined ? saved[k] : d, placeholder: ph || '' });
    const side = inp('side', 'Let\'s connect'), title = inp('title', 'Mi negocio'), sub = inp('sub', ''), w = h('input', { type: 'number', step: 'any', min: '40', value: saved.w || (isInch() ? '4' : '100') }), t = h('input', { type: 'number', step: 'any', min: '0.5', value: saved.t || (isInch() ? '0.12' : '3') });
    const labs = [0, 1, 2].map(i => inp('l' + i, ['Facebook', 'Instagram', 'Google'][i], 'Etiqueta')), urls = [0, 1, 2].map(i => inp('u' + i, ['https://facebook.com/', 'https://instagram.com/', 'https://google.com/'][i], 'https://…'));
    const fsel = (k, d) => { const e = h('select', {}, ...FONTS.map(x => h('option', { value: x.id }, x.name))); e.value = saved[k] || d; return e; };
    const font1 = fsel('font1', 'greatvibes'), font2 = fsel('font2', 'montserrat');
    const prev = h('div', { class: 'cw-preview dm-preview' });
    const opts = () => ({ side: side.value, title: title.value, sub: sub.value, w: Math.max(40, (parseFloat(w.value) || 0) * unitMM), t: Math.max(0.5, (parseFloat(t.value) || 0) * unitMM), font1: font1.value, font2: font2.value, qrs: [0, 1, 2].map(i => ({ label: labs[i].value, url: urls[i].value })) });
    const refresh = () => {
      const before = new Set(Object.keys(doc.assets || {})), shapes = qrSignShapes(opts(), 0, 0), paths = [], marks = [];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const s of shapes) {
        const r = evalShape(s); if (!r || !r.bbox) continue;
        x0 = Math.min(x0, r.bbox.x); y0 = Math.min(y0, r.bbox.y); x1 = Math.max(x1, r.bbox.x + r.bbox.w); y1 = Math.max(y1, r.bbox.y + r.bbox.h);
        for (const it of r.items) for (const p of it.polys) if (p.closed) (it.op === 'corte' ? paths : marks).push('M' + p.pts.map(q => q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join('L') + 'Z');
      }
      for (const k of Object.keys(doc.assets || {})) if (!before.has(k)) delete doc.assets[k];
      const ww = x1 - x0;
      prev.innerHTML = `<svg viewBox="${x0 - 3} ${y0 - 3} ${ww + 6} ${y1 - y0 + 6}" width="100%"><path d="${paths.join('')}" fill="#fff" fill-rule="evenodd" stroke="#d33" stroke-width="${Math.max(0.25, ww / 500)}"/><path d="${marks.join('')}" fill="#222" fill-rule="evenodd" stroke="#36c" stroke-width="${Math.max(0.1, ww / 1200)}"/></svg>`;
    };
    let tm = 0; const later = () => { clearTimeout(tm); tm = setTimeout(async () => { try { await Promise.all([loadFont(font1.value), loadFont(font2.value)]); } catch (e) { } refresh(); }, 250); };
    const all = [side, title, sub, w, t, font1, font2, ...labs, ...urls]; all.forEach(el => el.addEventListener('input', later));
    const go = h('button', { class: 'primary' }, 'Crear el letrero');
    go.onclick = async () => {
      const o = opts();
      try { await Promise.all([loadFont(o.font1), loadFont(o.font2)]); } catch (e) { }
      try { localStorage.setItem('evergreen-love-studio:letrero-qr', JSON.stringify({ side: side.value, title: title.value, sub: sub.value, w: w.value, t: t.value, font1: o.font1, font2: o.font2, ...Object.fromEntries([0, 1, 2].flatMap(i => [['l' + i, labs[i].value], ['u' + i, urls[i].value]])) })); } catch (e) { }
      evaluateParams(); evaluateAll();
      const b = unionBox([...evalCache.values()].map(r => r.bbox));
      const made = qrSignShapes(o, b ? b.x + b.w + 10 : 0, b ? b.y : 0);
      doc.shapes.push(...made); sel = new Set(made.map(s => s.id));
      close(); checkpoint(); fullRender(); fitView();
      msg('Letrero creado: arco trasero, panel frontal con los QR grabados y la base con su ranura. Prueba los QR con tu celular en un trozo de prueba antes de cortar todo.');
    };
    const row = (label, el) => h('label', { class: 'cw-row' }, h('span', {}, label), el);
    dialog.append(h('h2', {}, 'Letrero con códigos QR'),
      h('p', { class: 'tip' }, 'Un arco con tu nombre y hasta tres códigos QR (redes, tienda, pagos). Los QR se graban y funcionan en cuanto los escanees. Los íconos no se dibujan: cada código lleva una etiqueta de texto.'),
      h('div', { class: 'cw-grid' },
        h('div', { class: 'cw-form' }, row('Texto curvo del arco', side), row('Título', title), row('Texto de abajo (teléfono…)', sub),
          ...[0, 1, 2].map(i => h('div', {}, row('Etiqueta del QR ' + (i + 1), labs[i]), row('Enlace del QR ' + (i + 1) + ' (vacío = no se pone)', urls[i]))),
          row(`Ancho del panel (${unitLabel()})`, w), row(`Grosor del material (${unitLabel()})`, t), row('Letra del título', font1), row('Letra de los textos', font2)),
        prev),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
    try { await Promise.all([loadFont(font1.value), loadFont(font2.value)]); } catch (e) { }
    refresh();
  }
  $('#btnQrSign').onclick = e => { e.stopPropagation(); menu.hidden = true; openQrSignDialog(); };

  /* ================= Llavero con contorno ================= */
  // El nombre se graba; el contorno que lo rodea (y la argolla del agujero) se corta
  function keychainShapes(o, ox, oy) {
    const f = mm => fmt(mm / unitMM), out = [];
    let y = oy;
    for (const raw of o.names.split(/\n+/).map(n => n.trim()).filter(Boolean).slice(0, 20)) {
      const name = o.upper ? raw.toUpperCase() : raw;
      const probe = evalShape({ id: 'kc-tmp', type: 'text', name: '', op: 'grabado', p: { texto: name, fuente: o.font, x: '0', y: '0', tam: f(o.size), rot: '0' } });
      if (!probe || !probe.bbox) continue;
      const bb = probe.bbox, pad = o.outline + o.holeD * 0.9, tx = ox + pad - bb.x, ty = y + pad - bb.y;
      const left = tx + bb.x, top = ty + bb.y, hx = left + o.hx, hy = top + o.hy;
      const mkText = op => ({ id: uid(), type: 'text', name, op, p: { texto: name, fuente: o.font, x: f(tx), y: f(ty), tam: f(o.size), rot: '0' } });
      const circ = (nm, d) => ({ id: uid(), type: 'circle', name: nm, op: 'corte', p: { x: f(hx), y: f(hy), d: f(d), rot: '0' } });
      const weld = { id: uid(), type: 'group', name: 'Contorno', op: 'corte', p: { mode: 'unir', x: '0', y: '0', rot: '0', off: f(o.outline) }, children: [mkText('corte'), circ('Argolla', o.holeD)] };
      out.push({ id: uid(), type: 'group', name: 'Llavero ' + name, op: 'corte', p: { mode: 'restar', x: '0', y: '0', rot: '0' }, children: [weld, circ('Agujero', o.holeD)] }, mkText('grabado'));
      y += bb.h + 2 * pad + 8;
    }
    return out;
  }
  async function openKeychainDialog() {
    const saved = (() => { try { return JSON.parse(localStorage.getItem('evergreen-love-studio:llavero2') || '{}'); } catch (e) { return {}; } })();
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-label': 'Llavero con contorno' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const names = h('textarea', { rows: '3', spellcheck: 'false', placeholder: 'Un nombre por línea' }, saved.names || 'Jaxi');
    const num = (k, d) => h('input', { type: 'number', step: 'any', value: saved[k + 'Mm'] !== undefined ? fmt(saved[k + 'Mm'] / unitMM, 3) : (isInch() ? fmt(d / 25.4, 3) : String(d)) });
    const size = num('size', 40), outline = num('outline', 3), holeD = num('holeD', 5), hx = num('hx', -2), hy = num('hy', 3);
    const font = h('select', {}, ...FONTS.map(x => h('option', { value: x.id }, x.name))); font.value = saved.font || 'chewy';
    const up = h('input', { type: 'checkbox' }); up.checked = saved.upper === true;
    const prev = h('div', { class: 'cw-preview dm-preview' });
    const mm = el => (parseFloat(el.value) || 0) * unitMM;
    const opts = () => ({ names: names.value, size: Math.max(8, mm(size)), outline: Math.max(0.5, mm(outline)), holeD: Math.max(1.5, mm(holeD)), hx: mm(hx), hy: mm(hy), font: font.value, upper: up.checked });
    const refresh = () => {
      const shapes = keychainShapes(opts(), 0, 0), cut = [], eng = [];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const s of shapes) {
        const r = evalShape(s); if (!r || !r.bbox) continue;
        x0 = Math.min(x0, r.bbox.x); y0 = Math.min(y0, r.bbox.y); x1 = Math.max(x1, r.bbox.x + r.bbox.w); y1 = Math.max(y1, r.bbox.y + r.bbox.h);
        for (const it of r.items) for (const p of it.polys) if (p.closed) (it.op === 'corte' ? cut : eng).push('M' + p.pts.map(q => q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join('L') + 'Z');
      }
      if (!cut.length) { prev.textContent = 'Escribe un nombre.'; return; }
      const w = x1 - x0;
      prev.innerHTML = `<svg viewBox="${x0 - 3} ${y0 - 3} ${w + 6} ${y1 - y0 + 6}" width="100%"><path d="${cut.join('')}" fill="#fff" fill-rule="evenodd" stroke="#d33" stroke-width="${Math.max(0.3, w / 400)}"/><path d="${eng.join('')}" fill="#8a4fd8" fill-rule="evenodd"/></svg>`;
    };
    let tm = 0; const later = () => { clearTimeout(tm); tm = setTimeout(async () => { try { await loadFont(font.value); } catch (e) { } refresh(); }, 150); };
    for (const el of [names, size, outline, holeD, hx, hy, font, up]) el.addEventListener('input', later);
    const go = h('button', { class: 'primary' }, 'Crear el llavero');
    go.onclick = async () => {
      const o = opts();
      try { await loadFont(o.font); } catch (e) { }
      try { localStorage.setItem('evergreen-love-studio:llavero2', JSON.stringify({ names: names.value, sizeMm: o.size, outlineMm: o.outline, holeDMm: o.holeD, hxMm: o.hx, hyMm: o.hy, font: o.font, upper: o.upper })); } catch (e) { }
      evaluateParams(); evaluateAll();
      const b = unionBox([...evalCache.values()].map(r => r.bbox));
      const made = keychainShapes(o, b ? b.x + b.w + 10 : 0, b ? b.y : 0);
      if (!made.length) { msg('Escribe un nombre.'); return; }
      doc.shapes.push(...made); sel = new Set(made.map(s => s.id));
      close(); checkpoint(); fullRender(); fitView();
      msg('Llavero creado: el nombre se graba y el contorno con la argolla se corta. Para cambiar el color de las letras, usa «Color» en el panel.');
    };
    const row = (label, el) => h('label', { class: 'cw-row' }, h('span', {}, label), el);
    dialog.append(h('h2', {}, 'Llavero con contorno'),
      h('p', { class: 'tip' }, 'El nombre se graba y se corta un contorno alrededor, con una argolla y su agujero. Mejor con letras gruesas y redondeadas.'),
      h('div', { class: 'cw-grid' },
        h('div', { class: 'cw-form' }, row('Nombre (uno por línea)', names), row('Tipografía', font), row(`Alto de las letras (${unitLabel()})`, size), row(`Grosor del contorno (${unitLabel()})`, outline), row(`Diámetro del agujero (${unitLabel()})`, holeD), row(`Agujero: mover a la derecha (${unitLabel()}; negativo = izquierda)`, hx), row(`Agujero: mover hacia abajo (${unitLabel()})`, hy), h('label', { class: 'check' }, up, ' Todo en mayúsculas')),
        prev),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
    try { await loadFont(font.value); } catch (e) { }
    refresh();
  }
  $('#btnKeychain2').onclick = e => { e.stopPropagation(); menu.hidden = true; openKeychainDialog(); };

  /* ================= Ajustar imágenes para grabar + Llavero con el logo del cliente ================= */
  // Procesa una imagen (canvas) para el láser: girar/voltear, brillo, contraste, gamma, blanco y negro, difuminado, invertir, fondo transparente y recorte de márgenes
  function adjustImageCanvas(src, st) {
    const rot = ((st.rot90 || 0) % 4 + 4) % 4, w0 = src.width, h0 = src.height;
    const c = document.createElement('canvas');
    c.width = rot % 2 ? h0 : w0; c.height = rot % 2 ? w0 : h0;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.save(); x.translate(c.width / 2, c.height / 2); x.rotate(rot * Math.PI / 2); x.scale(st.flipX ? -1 : 1, st.flipY ? -1 : 1); x.drawImage(src, -w0 / 2, -h0 / 2); x.restore();
    const id = x.getImageData(0, 0, c.width, c.height), d = id.data, W = c.width, H = c.height, n = W * H;
    const C = (st.contrast || 0) * 2.55, f = (259 * (C + 255)) / (255 * (259 - C)), br = (st.brightness || 0) * 1.27, gm = 1 / Math.max(0.1, st.gamma || 1);
    const tone = v => { v = f * (v - 128 + br) + 128; v = Math.max(0, Math.min(255, v)); return gm === 1 ? v : 255 * Math.pow(v / 255, gm); };
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = tone(d[i * 4]), g = tone(d[i * 4 + 1]), b = tone(d[i * 4 + 2]);
      d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b;
      lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
    const mode = st.mode || 'color';
    if (mode !== 'color') {
      if (mode === 'difuminado') {
        const e = Float32Array.from(lum);
        for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
          const i = y * W + xx, o = e[i] < 128 ? 0 : 255, er = e[i] - o; lum[i] = o;
          if (xx + 1 < W) e[i + 1] += er * 7 / 16;
          if (y + 1 < H) { if (xx > 0) e[i + W - 1] += er * 3 / 16; e[i + W] += er * 5 / 16; if (xx + 1 < W) e[i + W + 1] += er * 1 / 16; }
        }
      } else if (mode === 'trama') {
        const B = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
        for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) lum[y * W + xx] = lum[y * W + xx] > (B[(y % 4) * 4 + (xx % 4)] + 0.5) * 16 ? 255 : 0;
      } else if (mode === 'umbral') {
        const t = st.level == null ? 128 : st.level;
        for (let i = 0; i < n; i++) lum[i] = lum[i] < t ? 0 : 255;
      }
      for (let i = 0; i < n; i++) {
        let v = st.invert ? 255 - lum[i] : lum[i];
        if (st.transparent) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 0; d[i * 4 + 3] = mode === 'gris' || mode === 'color' ? Math.round(255 - v) : (v < 128 ? 255 : 0); }
        else { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
      }
    } else if (st.invert) {
      for (let i = 0; i < n; i++) { d[i * 4] = 255 - d[i * 4]; d[i * 4 + 1] = 255 - d[i * 4 + 1]; d[i * 4 + 2] = 255 - d[i * 4 + 2]; }
    }
    x.putImageData(id, 0, 0);
    if (!st.trim) return c;
    // recorta los márgenes vacíos (transparentes o casi blancos)
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
      const i = (y * W + xx) * 4, empty = d[i + 3] < 12 || (d[i] > 244 && d[i + 1] > 244 && d[i + 2] > 244);
      if (!empty) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < x0) return c;
    const pad = Math.round(Math.max(W, H) * 0.01) + 1; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
    const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
    o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
    return o;
  }
  // Controles comunes del ajuste de imagen (los usa la herramienta de la imagen y el llavero con logo)
  function adjustControls(st, onChange, opts = {}) {
    const rows = [];
    const modeSel = h('select', {}, ...[['color', 'A color (tal cual)'], ['gris', 'Grises'], ['difuminado', 'Puntos (difuminado, para fotos)'], ['trama', 'Trama ordenada'], ['umbral', 'Blanco y negro (umbral)']].map(([v, t]) => h('option', { value: v }, t)));
    modeSel.value = st.mode; modeSel.onchange = () => { st.mode = modeSel.value; lvl.el.hidden = st.mode !== 'umbral'; onChange(); };
    const bri = sliderRow('Brillo', -100, 100, 1, st.brightness, v => { st.brightness = v; onChange(); });
    const con = sliderRow('Contraste', -100, 100, 1, st.contrast, v => { st.contrast = v; onChange(); });
    const gam = sliderRow('Medios tonos (gamma)', 0.3, 3, 0.05, st.gamma, v => { st.gamma = v; onChange(); }, v => v.toFixed(2));
    const lvl = sliderRow('Umbral', 1, 254, 1, st.level == null ? 128 : st.level, v => { st.level = v; onChange(); }); lvl.el.hidden = st.mode !== 'umbral';
    const chk = (label, key) => { const i = h('input', { type: 'checkbox' }); i.checked = !!st[key]; i.onchange = () => { st[key] = i.checked; onChange(); }; return h('label', { class: 'check' }, i, ' ' + label); };
    const btn = (label, fn, title) => h('button', { type: 'button', title: title || label, onclick: () => { fn(); onChange(); } }, label);
    return [h('label', {}, 'Cómo se graba', modeSel), bri.el, con.el, gam.el, lvl.el,
      chk('Invertir (claro ↔ oscuro)', 'invert'), chk('Fondo transparente (solo se graba lo oscuro)', 'transparent'), chk('Recortar márgenes vacíos', 'trim'),
      h('div', { class: 'btn-grid' }, btn('↻ Girar', () => { st.rot90 = ((st.rot90 || 0) + 1) % 4; }), btn('↔ Voltear', () => { st.flipX = !st.flipX; }, 'Espejo de izquierda a derecha'), btn('↕ Voltear', () => { st.flipY = !st.flipY; }, 'Espejo de arriba abajo'),
        btn('Restablecer', () => { Object.assign(st, { brightness: 0, contrast: 0, gamma: 1, mode: 'color', level: 128, invert: false, transparent: false, trim: false, rot90: 0, flipX: false, flipY: false }); modeSel.value = 'color'; bri.inp.value = con.inp.value = 0; bri.out.textContent = con.out.textContent = '0'; gam.inp.value = 1; gam.out.textContent = '1.00'; lvl.el.hidden = true; }))];
  }
  const newAdjust = () => ({ brightness: 0, contrast: 0, gamma: 1, mode: 'color', level: 128, invert: false, transparent: false, trim: false, rot90: 0, flipX: false, flipY: false });
  async function openAdjustTool(s) {
    const a = doc.assets[s.p.asset];
    if (!a || a.kind !== 'image') return;
    if ((num(s, 'rot', 0) || 0) !== 0) { msg('Pon la rotación de la imagen en 0° para ajustarla.'); return; }
    let img;
    try { img = await loadImage(a.href); } catch (e) { msg('No se pudo leer la imagen.'); return; }
    const W = workCanvas(img, 1600), P = workCanvas(img, 600), st = newAdjust();
    const { dialog, close, head } = imageDialog('Ajustar imagen para grabar', 'Mejora el contraste, convierte a puntos o a blanco y negro, voltea o gira. Lo que ves es lo que se graba: en la madera, lo oscuro se quema.');
    const view = h('canvas', { class: 'imgtool-canvas' });
    const draw = () => {
      const o = adjustImageCanvas(P.c, st); view.width = o.width; view.height = o.height;
      const c = view.getContext('2d'); c.fillStyle = '#e8cfa0'; c.fillRect(0, 0, o.width, o.height); c.drawImage(o, 0, 0);
    };
    const go = h('button', { class: 'primary' }, 'Aplicar a la imagen');
    go.onclick = () => {
      const x = len(s, 'x'), y = len(s, 'y'), wmm = Math.abs(len(s, 'w')), hmm = s.p.prop === 'no' ? Math.abs(len(s, 'h')) : wmm * a.h / a.w;
      const k = wmm / W.w, cx = x + wmm / 2, cy = y + hmm / 2, o = adjustImageCanvas(W.c, st), nid = 'a' + uid();
      doc.assets[nid] = { ...a, w: o.width, h: o.height, href: o.toDataURL('image/png'), realW: a.realW ? a.realW * o.width / W.w : a.realW };
      s.p.asset = nid; s.p.w = fmt(o.width * k / unitMM, 3);
      if (s.p.prop === 'no') s.p.h = fmt(o.height * k / unitMM, 3);
      const nh = s.p.prop === 'no' ? o.height * k : o.width * k * o.height / o.width;
      s.p.x = fmt((cx - o.width * k / 2) / unitMM); s.p.y = fmt((cy - nh / 2) / unitMM);
      close(); checkpoint(); fullRender();
      msg('Imagen ajustada. Puedes volver a ajustarla, quitarle el fondo o vectorizarla.');
    };
    dialog.append(...head, h('div', { class: 'imgtool' }, h('div', { class: 'imgtool-view' }, view), h('div', { class: 'imgtool-side' }, ...adjustControls(st, draw))), h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal(); draw();
  }

  // ----- Llavero con el logo del cliente -----
  function clientKeychainShapes(o, ox, oy, logo) {
    const K = unitMM, f = mm => fmt(mm / K, 4), W = o.w, H = o.h, out = [];
    const m = Math.max(3, Math.min(W, H) * 0.08), earD = o.holeD + 2 * o.ringW, r = o.shape === 'pill' ? H / 2 : Math.min(o.r, H / 2, W / 2);
    const hole = o.hole === 'izq' ? [-earD * 0.22, H / 2] : o.hole === 'der' ? [W + earD * 0.22, H / 2] : [W / 2, -earD * 0.22];
    const rect = (nm, op, x, y, w, h2, rr) => ({ id: uid(), type: 'rect', name: nm, op, p: { x: f(ox + x), y: f(oy + y), w: f(w), h: f(h2), r: f(rr), rot: '0' } });
    const circ = (nm, op, x, y, d) => ({ id: uid(), type: 'circle', name: nm, op, p: { x: f(ox + x), y: f(oy + y), d: f(d), rot: '0' } });
    const grp = (nm, op, mode, kids) => ({ id: uid(), type: 'group', name: nm, op, p: { mode, x: '0', y: '0', rot: '0' }, children: kids });
    const roll = o.shape === 'rollo', rollW = roll ? Math.min(H * 0.34, W * 0.3) : 0, px0 = roll ? rollW * 0.62 : 0, pw = W - px0;
    if (roll) { hole[0] = o.hole === 'izq' ? px0 + pw * 0.2 : o.hole === 'der' ? px0 + pw * 0.8 : px0 + pw / 2; hole[1] = -earD * 0.22; }
    const bodyKids = roll
      ? [rect('Papel', 'corte', px0, 0, pw, H, Math.min(o.r, 8)), rect('Rollo', 'corte', 0, -H * 0.02, rollW, H * 0.9, rollW / 2), circ('Vuelta del rollo', 'corte', rollW * 0.5, H - rollW * 0.5, rollW * 1.22), circ('Argolla', 'corte', hole[0], hole[1], earD)]
      : [rect('Placa', 'corte', 0, 0, W, H, r), circ('Argolla', 'corte', hole[0], hole[1], earD)];
    out.push(grp('Llavero ' + (o.name || 'cliente'), 'corte', 'restar', [grp('Contorno', 'corte', 'unir', bodyKids), circ('Agujero', 'corte', hole[0], hole[1], o.holeD)]));
    if (roll) {
      // el rollo: línea de brillo, contorno interior y la espiral de la vuelta (todo marcado)
      const g1 = Math.max(1.6, rollW * 0.12);
      out.push(rect('Contorno del rollo', 'marcado', g1, g1 * 1.4, rollW - 2 * g1, H * 0.9 - 3 * g1, Math.max(0, rollW / 2 - g1)), { id: uid(), type: 'line', name: 'Brillo del rollo', op: 'marcado', p: { x: f(ox + rollW * 0.3), y: f(oy + rollW * 0.7), x2: f(ox + rollW * 0.3), y2: f(oy + H * 0.62) } },
        circ('Espiral 1', 'marcado', rollW * 0.5, H - rollW * 0.5, rollW * 0.92), circ('Espiral 2', 'marcado', rollW * 0.5, H - rollW * 0.5, rollW * 0.6), circ('Espiral 3', 'marcado', rollW * 0.5, H - rollW * 0.5, rollW * 0.28));
    }
    if (o.frame) { const g = Math.max(2, m * 0.45); if (roll) out.push(rect('Marco', 'marcado', px0 + g, g, pw - 2 * g, H - 2 * g, 5)); else out.push(rect('Marco', 'marcado', g, g, W - 2 * g, H - 2 * g, Math.max(0, r - g))); }
    // Plano de arquitectura con líneas de cota (marcado): paredes dobles, tabiques, puertas y medidas
    const planPolysMM = (zx, zy, zw, zh) => {
      const a = zx + 7, b = zx + zw, c = zy + 5, d = zy + zh - 6, L = [], rc = (x, y, w, h) => ({ closed: true, op: 'marcado', pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] });
      const ln = (x1, y1, x2, y2) => L.push({ closed: false, op: 'marcado', pts: [[x1, y1], [x2, y2]] });
      const sw = Math.min(b - a, d - c) * 0.025 + 0.4, W2 = b - a, H2 = d - c;
      L.push(rc(a, c, W2, H2), rc(a + sw, c + sw, W2 - 2 * sw, H2 - 2 * sw));
      const vx1 = a + W2 * 0.34, vx2 = a + W2 * 0.66, hy = c + H2 * 0.56;
      ln(vx1, c, vx1, c + H2 * 0.5); ln(vx1 + sw, c, vx1 + sw, c + H2 * 0.5);
      ln(vx2, c, vx2, c + H2 * 0.4); ln(vx2 + sw, c, vx2 + sw, c + H2 * 0.4);
      ln(vx1 - W2 * 0.12, c + H2 * 0.5, vx1 + W2 * 0.05, c + H2 * 0.5); ln(a, hy, a + W2 * 0.55, hy); ln(a, hy + sw, a + W2 * 0.55, hy + sw);
      ln(a + W2 * 0.55, hy, a + W2 * 0.55, d); ln(a + W2 * 0.55 + sw, hy, a + W2 * 0.55 + sw, d); ln(a + W2 * 0.55, hy, b, hy);
      // puertas: arcos
      const arc = (cx, cy, rr, a0, a1) => { const pts = []; for (let i = 0; i <= 10; i++) { const t = a0 + (a1 - a0) * i / 10; pts.push([cx + rr * Math.cos(t), cy + rr * Math.sin(t)]); } L.push({ closed: false, op: 'marcado', pts }); };
      const dr = Math.min(W2, H2) * 0.1; arc(vx1 + W2 * 0.02, c + H2 * 0.5, dr, -Math.PI / 2, 0); arc(a + W2 * 0.3, hy, dr, Math.PI / 2, Math.PI); arc(a + W2 * 0.78, hy, dr, 0, Math.PI / 2);
      // cotas: arriba y a la izquierda, con marcas en los extremos y en las divisiones
      const dy = c - 2.6, dx = a - 3.2, t = 1.1;
      ln(a, dy, b, dy); for (const x of [a, vx1, vx2, b]) ln(x, dy - t, x, dy + t);
      ln(dx, c, dx, d); for (const y of [c, hy, d]) ln(dx - t, y, dx + t, y);
      ln(a, d + 3, b, d + 3); for (const x of [a, a + W2 * 0.55, b]) ln(x, d + 3 - t, x, d + 3 + t);
      out.push(importObject('Plano de arquitectura', L.map(pl => ({ ...pl, pts: pl.pts.map(([x, y]) => [ox + x, oy + y]) })), []));
    };
    // Escuadra y compás (decoración), grabados como líneas
    const toolsShapes = (zx, zy, zw, zh) => {
      const L = [], tw = Math.min(zw * 0.55, zh * 1.4), th = Math.min(zh, tw * 0.85);
      const tx = zx + zw - tw, ty = zy + zh - th;
      L.push({ closed: true, op: 'marcado', pts: [[tx, ty + th], [tx + tw, ty], [tx + tw, ty + th]] }, { closed: true, op: 'marcado', pts: [[tx + tw * 0.45, ty + th * 0.92], [tx + tw * 0.86, ty + th * 0.4], [tx + tw * 0.86, ty + th * 0.92]] });
      const cx = zx + zw * 0.18, cy = zy;
      L.push({ closed: false, op: 'marcado', pts: [[cx, cy], [cx - zw * 0.12, cy + zh]] }, { closed: false, op: 'marcado', pts: [[cx, cy], [cx + zw * 0.1, cy + zh]] }, { closed: false, op: 'marcado', pts: [[cx - zw * 0.04, cy + zh * 0.42], [cx + zw * 0.045, cy + zh * 0.42]] });
      out.push(importObject('Escuadra y compás', L.map(pl => ({ ...pl, pts: pl.pts.map(([x, y]) => [ox + x, oy + y]) })), []));
    };
    // zonas
    const hasText = !!(o.name.trim() || o.tag.trim());
    let lz = { x: m, y: m, w: W - 2 * m, h: H - 2 * m }, tz = null;
    if (roll) {
      // rollo de plano: a la izquierda el plano con medidas, a la derecha el logo y el nombre
      const gx = px0 + Math.max(3, m * 0.9), gw = pw - 2 * Math.max(3, m * 0.9), planW = o.plan ? gw * 0.54 : 0, rx = gx + planW + (o.plan ? gw * 0.04 : 0), rw = gw - planW - (o.plan ? gw * 0.04 : 0);
      if (o.plan) planPolysMM(gx, Math.max(3, m * 0.9), planW, H - 2 * Math.max(3, m * 0.9));
      const ry = Math.max(3, m * 0.9), rh = H - 2 * ry;
      if (logo && hasText) { lz = { x: rx, y: ry, w: rw, h: rh * 0.42 }; tz = { x: rx, y: ry + rh * 0.44, w: rw, h: rh * 0.38 }; }
      else if (logo) lz = { x: rx, y: ry, w: rw, h: rh }; else if (hasText) tz = { x: rx, y: ry, w: rw, h: rh };
      if (o.tools) toolsShapes(rx, ry + rh * 0.84, rw, rh * 0.16);
    } else if (hasText && logo && o.layout !== 'logo') {
      if (o.layout === 'arriba') { const lh = (H - 2 * m) * 0.6; lz = { x: m, y: m, w: W - 2 * m, h: lh }; tz = { x: m, y: m + lh, w: W - 2 * m, h: H - 2 * m - lh }; }
      else { const lw = (W - 2 * m) * 0.42; if (o.layout === 'izq') { lz = { x: m, y: m, w: lw, h: H - 2 * m }; tz = { x: m + lw + m * 0.6, y: m, w: W - 2 * m - lw - m * 0.6, h: H - 2 * m }; } else { lz = { x: W - m - lw, y: m, w: lw, h: H - 2 * m }; tz = { x: m, y: m, w: W - 2 * m - lw - m * 0.6, h: H - 2 * m }; } }
    } else if (hasText) tz = { x: m, y: m, w: W - 2 * m, h: H - 2 * m };
    if (o.layout === 'logo' && logo && !roll) tz = null;
    const logoOut = [];
    if (logo) {
      const sc = Math.min(lz.w / logo.w, lz.h / logo.h) * o.logoScale, lw2 = logo.w * sc, lh2 = logo.h * sc, lx = lz.x + (lz.w - lw2) / 2, ly = lz.y + (lz.h - lh2) / 2;
      if (logo.kind === 'vector') logoOut.push(importObject('Logo del cliente', logo.polys.map(pl => ({ closed: pl.closed, op: 'grabado', pts: pl.pts.map(([px, py]) => [ox + lx + px * sc, oy + ly + py * sc]) })), []));
      else {
        const id = 'a' + uid(); doc.assets = doc.assets || {};
        doc.assets[id] = { kind: 'image', name: 'Logo del cliente', w: logo.canvas.width, h: logo.canvas.height, href: logo.canvas.toDataURL('image/png'), realW: lw2 };
        logoOut.push({ id: uid(), type: 'import', name: 'Logo del cliente', op: 'grabado', p: { asset: id, x: f(ox + lx), y: f(oy + ly), w: f(lw2, 3), h: f(lh2, 3), prop: 'si', rot: '0' } });
      }
    }
    out.push(...logoOut);
    if (tz) {
      const wid = (str, sz) => measureTextWidth(str, sz, o.font), fitW = tz.w, nm = o.name.trim(), tg = o.tag.trim();
      // El nombre largo se parte en dos líneas si así se puede leer más grande
      const fitSize = (arr, top) => { let sz = top; while (sz > 1.5 && arr.some(t => wid(t, sz) > fitW)) sz *= 0.95; return sz; };
      let nameLines = nm ? [nm] : [];
      const cap = Math.min(tz.h * 0.5, W * 0.2);
      if (nm && /\s/.test(nm)) {
        const words = nm.split(/\s+/); let best = null;
        for (let k = 1; k < words.length; k++) { const arr = [words.slice(0, k).join(' '), words.slice(k).join(' ')], sz = fitSize(arr, cap); if (!best || sz > best.sz) best = { arr, sz }; }
        if (best && best.sz > fitSize([nm], cap) * 1.2 && tz.h >= best.sz * 2.4) nameLines = best.arr;
      }
      const sizes = [];
      const nameSz = nameLines.length ? fitSize(nameLines, nameLines.length > 1 ? cap : Math.min(cap, tz.h * 0.6)) : 0;
      const tagSz = tg ? fitSize([tg], Math.max(2, (nameSz || cap) * 0.55)) : 0;
      const lines = [...nameLines.map(t => [t, nameSz]), ...(tg ? [[tg, tagSz]] : [])];
      const tot = lines.reduce((a, l) => a + l[1] * 1.2, 0); let yy = tz.y + (tz.h - tot) / 2;
      lines.forEach(([str, sz]) => { yy += sz; out.push({ id: uid(), type: 'text', name: str, op: 'grabado', p: { texto: str, fuente: o.font, x: f(ox + tz.x + (tz.w - wid(str, sz)) / 2), y: f(oy + yy), tam: f(sz), rot: '0' } }); yy += sz * 0.2; });
    }
    return out;
  }
  async function openClientKeychainDialog() {
    const saved = (() => { try { return JSON.parse(localStorage.getItem('evergreen-love-studio:llavero-logo') || '{}'); } catch (e) { return {}; } })();
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-label': 'Llavero con el logo del cliente' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const mmv = (k, d) => saved[k + 'Mm'] !== undefined ? fmt(saved[k + 'Mm'] / unitMM, 3) : (isInch() ? fmt(d / 25.4, 3) : String(d));
    const numIn = (k, d) => h('input', { type: 'number', step: 'any', min: '0', value: mmv(k, d) });
    const name = h('input', { type: 'text', value: saved.name !== undefined ? saved.name : 'Ingeniería & Construcción' }), tag = h('input', { type: 'text', value: saved.tag || '' });
    const wI = numIn('w', 90), hI = numIn('h', 55), rI = numIn('r', 6), holeI = numIn('holeD', 5);
    const sel = (opts, cur) => { const e = h('select', {}, ...opts.map(([v, t]) => h('option', { value: v }, t))); e.value = cur; return e; };
    const shape = sel([['rollo', 'Rollo de plano (con plano y medidas)'], ['rect', 'Rectángulo redondeado'], ['pill', 'Píldora (extremos redondos)']], saved.shape || 'rollo');
    const mkChk = (on, label) => { const c = h('input', { type: 'checkbox' }); c.checked = on; return [c, h('label', { class: 'check' }, c, ' ' + label)]; };
    const [planC, planL] = mkChk(saved.plan !== false, 'Plano de arquitectura con medidas (solo en el rollo)'), [toolsC, toolsL] = mkChk(saved.tools !== false, 'Escuadra y compás (solo en el rollo)');
    const layout = sel([['izq', 'Logo a la izquierda, texto a la derecha'], ['der', 'Logo a la derecha, texto a la izquierda'], ['arriba', 'Logo arriba, texto abajo'], ['logo', 'Solo el logo']], saved.layout || 'izq');
    const holeSel = sel([['arriba', 'Agujero arriba (centro)'], ['izq', 'Agujero a la izquierda'], ['der', 'Agujero a la derecha']], saved.hole || 'arriba');
    const font = h('select', {}, ...FONTS.map(x => h('option', { value: x.id }, x.name))); font.value = saved.font || 'montserrat';
    const frame = h('input', { type: 'checkbox' }); frame.checked = saved.frame !== false;
    const scaleR = sliderRow('Tamaño del logo', 40, 100, 1, saved.logoScale || 92, () => later(), v => v + ' %');
    const logoState = { kind: null, src: null, vec: null, name: '' };
    const adj = Object.assign(newAdjust(), { mode: 'umbral', contrast: 10, trim: true }, saved.adj || {});
    const fileIn = h('input', { type: 'file', accept: 'image/*,.svg' });
    const logoMode = sel([['vector', 'Logo limpio de un solo color (vectorizar)'], ['imagen', 'Imagen con tonos o a color (ajustable)']], saved.logoMode || 'vector');
    const adjBox = h('div', { class: 'imgtool-side' }); const vecBox = h('div', { class: 'imgtool-side' });
    const prev = h('div', { class: 'cw-preview dm-preview kc-prev', title: 'Arrastra aquí el logo, o pégalo con Cmd+V' });
    let vecLevel = saved.vecLevel || null, vecInvert = false, logoCache = null;
    const status = h('p', { class: 'tip', role: 'status' }, 'Todavía no hay logo: elige un archivo (PNG, JPG o SVG), arrástralo a esta ventana o pégalo con Cmd+V.');
    const opts = () => ({ name: name.value, tag: tag.value, w: Math.max(20, (parseFloat(wI.value) || 0) * unitMM), h: Math.max(15, (parseFloat(hI.value) || 0) * unitMM), r: Math.max(0, (parseFloat(rI.value) || 0) * unitMM), holeD: Math.max(1.5, (parseFloat(holeI.value) || 0) * unitMM), ringW: 3, shape: shape.value, layout: layout.value, hole: holeSel.value, font: font.value, frame: frame.checked, plan: planC.checked, tools: toolsC.checked, logoScale: scaleR.inp.value / 100 });
    const buildLogo = () => {
      if (logoState.kind === 'svg') return logoState.vec ? { kind: 'vector', w: logoState.vec.w, h: logoState.vec.h, polys: logoState.vec.polys } : null;
      if (!logoState.src) return null;
      if (logoMode.value === 'vector') {
        const sc = workCanvas(logoState.src, 500), pre = adjustImageCanvas(sc.c, { ...newAdjust(), mode: 'color', trim: true }), id = pre.getContext('2d').getImageData(0, 0, pre.width, pre.height);
        const lvl = vecLevel == null ? otsuLevel(grayOf(id.data, pre.width, pre.height)) : vecLevel;
        const loops = traceImageData(id, pre.width, pre.height, { level: lvl, blur: 1, tol: 0.6, minArea: 12, invert: vecInvert });
        if (!loops.length) return null;
        return { kind: 'vector', w: pre.width, h: pre.height, polys: loops.map(lp => ({ closed: true, pts: lp })), level: lvl };
      }
      const wc = workCanvas(logoState.src, 900);
      return { kind: 'image', w: 0, h: 0, canvas: adjustImageCanvas(wc.c, adj) };
    };
    const refresh = () => {
      let lg = buildLogo(); if (lg && lg.kind === 'image') { lg.w = lg.canvas.width; lg.h = lg.canvas.height; }
      logoCache = lg;
      const o = opts(), before = new Set(Object.keys(doc.assets || {})), shapes = clientKeychainShapes(o, 0, 0, lg), cut = [], eng = [], marks = [], img = [];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const s of shapes) {
        const r = evalShape(s); if (!r || !r.bbox) { continue; }
        x0 = Math.min(x0, r.bbox.x); y0 = Math.min(y0, r.bbox.y); x1 = Math.max(x1, r.bbox.x + r.bbox.w); y1 = Math.max(y1, r.bbox.y + r.bbox.h);
        for (const it of r.items) {
          for (const p of it.polys) { const d = 'M' + p.pts.map(q => q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join('L') + (p.closed ? 'Z' : ''); if (!p.closed) marks.push(d); else (it.op === 'corte' ? cut : it.op === 'marcado' ? marks : eng).push(d); }
          for (const g of it.images || []) img.push(`<image href="${g.href}" x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}"/>`);
        }
      }
      for (const k of Object.keys(doc.assets || {})) if (!before.has(k)) delete doc.assets[k];
      const w = x1 - x0, pad = 4;
      prev.innerHTML = `<svg viewBox="${x0 - pad} ${y0 - pad} ${w + 2 * pad} ${y1 - y0 + 2 * pad}" width="100%"><rect x="${x0 - pad}" y="${y0 - pad}" width="${w + 2 * pad}" height="${y1 - y0 + 2 * pad}" fill="#e8cfa0"/><path d="${cut.join('')}" fill="#f1dcb4" fill-rule="evenodd" stroke="#d33" stroke-width="${Math.max(0.3, w / 400)}"/>${img.join('')}<path d="${marks.join('')}" fill="none" stroke="#6b4a2b" stroke-width="${Math.max(0.2, w / 500)}"/><path d="${eng.join('')}" fill="#3a2412" fill-rule="evenodd"/></svg>`;
      status.textContent = lg ? (logoState.kind === 'svg' ? 'Logo SVG listo.' : logoMode.value === 'vector' ? `Logo vectorizado: ${lg.polys.length} contorno(s). Ajusta el umbral si falta o sobra detalle.` : 'Logo como imagen ajustable.') : (logoState.src || logoState.vec ? 'No se encontró ninguna forma en el logo: prueba con «Imagen con tonos» o mueve el umbral.' : status.textContent);
      vecBox.hidden = !(logoState.kind === 'img' && logoMode.value === 'vector'); adjBox.hidden = !(logoState.kind === 'img' && logoMode.value === 'imagen');
    };
    let tm = 0; const later = () => { clearTimeout(tm); tm = setTimeout(async () => { try { await loadFont(font.value); } catch (e) { } refresh(); }, 140); };
    const levelRow = sliderRow('Umbral (qué es logo)', 1, 254, 1, vecLevel || 128, v => { vecLevel = v; later(); });
    const invSel = sel([['no', 'El logo es lo oscuro'], ['si', 'El logo es lo claro']], 'no'); invSel.onchange = () => { vecInvert = invSel.value === 'si'; later(); };
    vecBox.append(levelRow.el, h('label', {}, 'Qué parte es el logo', invSel));
    adjBox.append(...adjustControls(adj, later));
    const setLogoFile = async file => {
      if (!file) return;
      try {
        if (/\.svg$/i.test(file.name) || /svg/.test(file.type)) {
          const a = importSvgFile(await file.text(), file.name);
          if (!a || a.kind !== 'vector' || !a.polys.length) throw new Error('el SVG no tiene trazos');
          logoState.kind = 'svg'; logoState.vec = { w: 1, h: a.h / a.w, polys: a.polys.map(pl => ({ closed: pl.closed, pts: pl.pts })) };
        } else {
          const im = await importImageLogo(file); const ic = await loadImage(im.href); const c = document.createElement('canvas'); c.width = ic.naturalWidth; c.height = ic.naturalHeight; c.getContext('2d').drawImage(ic, 0, 0);
          logoState.kind = 'img'; logoState.src = c; vecLevel = null; levelRow.inp.value = 128;
        }
        logoState.name = file.name; later();
      } catch (e) { console.error('logo', e); msg('No se pudo leer el logo: ' + e.message); }
    };
    fileIn.onchange = () => setLogoFile(fileIn.files[0]);
    dialog.addEventListener('paste', e => { const f2 = [...(e.clipboardData && e.clipboardData.files || [])].find(x => /^image\//.test(x.type)); if (f2) { e.preventDefault(); setLogoFile(f2); } });
    for (const t of ['dragover', 'drop']) prev.addEventListener(t, e => { e.preventDefault(); if (t === 'drop') setLogoFile(e.dataTransfer.files[0]); });
    const row = (label, el) => h('label', { class: 'cw-row' }, h('span', {}, label), el);
    for (const el of [name, tag, wI, hI, rI, holeI, shape, layout, holeSel, font, frame, logoMode, planC, toolsC]) el.addEventListener('input', later);
    // al elegir el rollo se propone un tamaño más grande, para que quepan el plano, el logo y el texto
    shape.addEventListener('change', () => { if (shape.value === 'rollo' && (parseFloat(wI.value) || 0) * unitMM < 85) { wI.value = fmt(90 / unitMM, 3); hI.value = fmt(55 / unitMM, 3); later(); } });
    const go = h('button', { class: 'primary' }, 'Crear el llavero');
    go.onclick = async () => {
      const o = opts();
      try { await loadFont(o.font); } catch (e) { }
      refresh();
      try { localStorage.setItem('evergreen-love-studio:llavero-logo', JSON.stringify({ name: name.value, tag: tag.value, wMm: o.w, hMm: o.h, rMm: o.r, holeDMm: o.holeD, shape: o.shape, layout: o.layout, hole: o.hole, font: o.font, frame: o.frame, plan: o.plan, tools: o.tools, logoScale: Math.round(o.logoScale * 100), logoMode: logoMode.value, adj })); } catch (e) { }
      evaluateParams(); evaluateAll();
      const b = unionBox([...evalCache.values()].map(r => r.bbox));
      const made = clientKeychainShapes(o, b ? b.x + b.w + 10 : 0, (b ? b.y : 0) + 10, logoCache);
      doc.shapes.push(...made); sel = new Set(made.map(s => s.id));
      close(); checkpoint(); fullRender(); fitView();
      msg(logoCache ? 'Llavero creado con el logo. Puedes mover, escalar o ajustar el logo seleccionándolo («Ajustar para grabar…»).' : 'Llavero creado sin logo: importa el logo del cliente con «Importar» o arrástralo a la página.');
    };
    dialog.append(h('h2', {}, 'Llavero con el logo del cliente'),
      h('p', { class: 'tip' }, 'Sube el logo (PNG, JPG o SVG), escribe el nombre de la empresa y listo: la app arma la placa con agujero, marco grabado, el logo y el texto.'),
      h('div', { class: 'cw-grid' },
        h('div', { class: 'cw-form' }, row('Logo del cliente', fileIn), row('Cómo usar el logo', logoMode), vecBox, adjBox, row('Empresa', name), row('Lema o texto pequeño', tag), row('Distribución', layout), scaleR.el,
          row('Forma', shape), row(`Ancho (${unitLabel()})`, wI), row(`Alto (${unitLabel()})`, hI), row(`Esquinas redondeadas (${unitLabel()})`, rI), row('Agujero', holeSel), row(`Diámetro del agujero (${unitLabel()})`, holeI), row('Tipografía', font), h('label', { class: 'check' }, frame, ' Marco grabado alrededor'), planL, toolsL, status),
        prev),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
    try { await loadFont(font.value); } catch (e) { }
    refresh();
  }
  $('#btnLogoKeychain').onclick = e => { e.stopPropagation(); menu.hidden = true; openClientKeychainDialog(); };
  // Arrastrar archivos (SVG, DXF, PNG, JPG) sobre la página los importa
  window.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files') && !e.target.closest('dialog')) e.preventDefault(); });
  window.addEventListener('drop', async e => {
    if (!e.dataTransfer || !e.dataTransfer.files.length || e.target.closest('dialog')) return;
    e.preventDefault();
    for (const f2 of e.dataTransfer.files) { try { await importFile(f2); } catch (err) { msg('No se pudo importar ' + f2.name + ': ' + err.message); } }
  });

  function openStretchDialog(s) {
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-label': 'Agrandar pieza' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const dx = h('input', { type: 'number', step: 'any', min: '0', value: '0' }), dy = h('input', { type: 'number', step: 'any', min: '0', value: '0' });
    const go = h('button', { class: 'primary' }, 'Agrandar');
    go.onclick = () => {
      evaluateParams(); evaluateAll();
      let cur = s;
      if (parseFloat(dx.value) > 0) cur = stretchShape(cur, 0, parseFloat(dx.value) * unitMM);
      evaluateParams(); evaluateAll();
      if (parseFloat(dy.value) > 0) cur = stretchShape(cur, 1, parseFloat(dy.value) * unitMM);
      sel = new Set([cur.id]); close(); checkpoint(); fullRender();
      msg(cur === s ? 'No se encontró un lugar donde estirar la pieza sin tocar los dedos o las ranuras.' : 'Pieza agrandada de forma pareja por los dos lados, sin cambiar dedos ni ranuras.');
    };
    dialog.append(h('h2', {}, 'Agrandar la pieza'), h('p', { class: 'tip' }, 'Suma esta medida al ancho o al alto. La app busca una línea en el centro, donde no haya dedos ni ranuras, y separa la pieza por ahí: los dedos y las ranuras no cambian de tamaño, solo el centro se alarga.'),
      h('div', { class: 'nest-grid' }, h('label', {}, `Sumar al ancho (${unitLabel()})`, dx), h('label', {}, `Sumar al alto (${unitLabel()})`, dy)),
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
  }

  // Las piezas que quedan dentro de otra (trozos de un calado, agujeros) se juntan con ella: así cada cara es una sola pieza
  function mergeNestedPieces(shapes) {
    evaluateParams(); evaluateAll();
    const info = shapes.map(s => { const r = evalCache.get(s.id); return r && r.bbox ? { s, b: r.bbox, area: r.bbox.w * r.bbox.h, items: r.items, kids: [] } : null; }).filter(Boolean);
    info.sort((a, c) => c.area - a.area);
    const inside = (k, p) => k.b.x >= p.b.x - 0.5 && k.b.y >= p.b.y - 0.5 && k.b.x + k.b.w <= p.b.x + p.b.w + 0.5 && k.b.y + k.b.h <= p.b.y + p.b.h + 0.5;
    const parentOf2 = new Map();
    for (const k of info) {
      let best = null;
      for (const p of info) if (p !== k && p.area > k.area * 1.0001 && inside(k, p) && (!best || p.area < best.area)) best = p;
      if (best) { let top = best; while (parentOf2.get(top)) top = parentOf2.get(top); parentOf2.set(k, top); }
    }
    const out = [];
    for (const p of info) {
      if (parentOf2.get(p)) continue;
      const kids = info.filter(k => parentOf2.get(k) === p);
      if (!kids.length) { out.push(p.s); continue; }
      const polys = [p, ...kids].flatMap(q => q.items.flatMap(it => it.polys.map(pl => ({ closed: pl.closed, op: it.op, pts: pl.pts.map(z => [z[0], z[1]]) }))));
      const o = importObject(p.s.name, polys, []);
      o.op = new Set(polys.map(pl => pl.op)).size === 1 ? polys[0].op : 'archivo';
      const list = listOf(p.s.id), i = list.indexOf(p.s);
      list.splice(i, 1, o);
      for (const k of kids) { const l2 = listOf(k.s.id), j = l2.indexOf(k.s); if (j >= 0) l2.splice(j, 1); }
      out.push(o);
    }
    return out;
  }
  async function openAssembleDialog(shapesIn) {
    evaluateParams(); evaluateAll();
    // Piezas que ya vienen de una caja de la app (o ya fueron armadas) saben cómo se arman: no se vuelve a adivinar nada.
    // Lo que se haya añadido (una torre, un adorno…) se pega a la pared sobre la que está en el lienzo, en el mismo lugar.
    {
      const list = shapesIn.filter(Boolean), cnt = new Map();
      for (const x of list) if (x.from && x.asm && doc.origins && doc.origins[x.from.gid]) cnt.set(x.from.gid, (cnt.get(x.from.gid) || 0) + 1);
      const [gid0, n0] = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0] || [null, 0];
      if (gid0 && n0 >= 4) {
        const known = list.filter(x => x.from && x.asm && x.from.gid === gid0 && x.asm.name !== 'Adorno'), extra = list.filter(x => !known.includes(x) && x.type === 'import' && doc.assets[x.p.asset] && doc.assets[x.p.asset].kind === 'vector');
        const og = doc.origins[gid0], tt = og.asm ? og.asm.t : 3;
        evaluateParams(); evaluateAll();
        const bb = x => { const r = evalCache.get(x.id); return r && r.bbox; };
        const walls = known.filter(x => /^(Cubierta )?(Frente|Atrás|Lado izquierdo|Lado derecho)$/i.test(x.asm.name) && bb(x));
        let placedN = 0;
        if (extra.length && walls.length) {
          const eb = extra.map(bb).filter(Boolean);
          if (eb.length) {
            const E = { x: Math.min(...eb.map(b => b.x)), y: Math.min(...eb.map(b => b.y)), x1: Math.max(...eb.map(b => b.x + b.w)), y1: Math.max(...eb.map(b => b.y + b.h)) };
            let tw = null, best = -Infinity;
            for (const w of walls) {
              const b = bb(w), ov = Math.max(0, Math.min(E.x1, b.x + b.w) - Math.max(E.x, b.x)) * Math.max(0, Math.min(E.y1, b.y + b.h) - Math.max(E.y, b.y));
              const sc = ov > 0 ? ov : -Math.hypot((E.x + E.x1) / 2 - (b.x + b.w / 2), (E.y + E.y1) / 2 - (b.y + b.h / 2));
              if (sc > best) { best = sc; tw = w; }
            }
            const wb = bb(tw), ax = tw.asm.ax, onWall = best > 0;
            const u0 = onWall ? E.x - wb.x : (wb.w - (E.x1 - E.x)) / 2, v0 = onWall ? E.y - wb.y : wb.h - (E.y1 - E.y); // sin tocar la pared: centrado y apoyado abajo (si es más alto, sobresale por arriba)
            extra.forEach((x, k) => {
              const b = bb(x); if (!b) return;
              const u = u0 + (b.x - E.x), v = v0 + (b.y - E.y);
              const o = [0, 1, 2].map(i => ax.o[i] + ax.eu[i] * u + ax.ev[i] * v + ax.out[i] * tt);
              x.from = { gid: gid0, name: og.asm ? og.asm.name : 'Caja' };
              x.asm = { name: 'Adorno', ax: { eu: ax.eu, ev: ax.ev, ew: ax.ew, o, out: ax.out } };
              x.name = 'Adorno' + (extra.length > 1 ? ' ' + (k + 1) : '');
              placedN++;
            });
            if (placedN) msg(`El adorno quedó pegado por fuera de «${tw.asm.name}», en el mismo lugar donde lo pusiste.`);
          }
        }
        if (placedN) { checkpoint(); fullRender(); }
        if (!extra.length || placedN) {
          open3D(gid0);
          if (!placedN) msg('Estas piezas ya saben cómo se arman: aquí está la caja en 3D.');
          else if (v3.model && v3.camera && v3.controls) {
            // la cámara se pone de frente al lado donde quedó el adorno (si no, podría quedar del lado que no se ve)
            const out = extra[0].asm.ax.out, R = Math.hypot(v3.model.W, v3.model.H, v3.model.D), tg = v3.controls.target;
            v3.controls.autoRotate = false;
            v3.camera.position.set(tg.x + out[0] * R * 1.6 + (out[0] || out[2] ? 0 : R * 0.6), tg.y + R * 0.3, tg.z + out[2] * R * 1.6 + (out[0] || out[2] ? 0 : R * 0.6));
            v3.controls.update();
          }
          return;
        }
      }
    }
    // Un solo archivo con varias piezas: se separa primero
    let shapes = shapesIn.filter(Boolean);
    if (shapes.length === 1 && shapes[0].type === 'import') {
      const a = doc.assets[shapes[0].p.asset];
      if (a && a.kind === 'vector' && splitPieces(a.polys).length > 1) {
        const created = splitImport(shapes[0], false);
        if (created) { shapes = created; sel = new Set(created.map(c => c.id)); checkpoint(); fullRender(); evaluateParams(); evaluateAll(); }
      }
    }
    // Las figuras sencillas pasan a ser dibujos editables
    shapes = shapes.map(s => (s.type !== 'import' && CONVERTIBLE.has(s.type)) ? (convertToEditable(s) || s) : s).filter(s => s.type === 'import' && doc.assets[s.p.asset] && doc.assets[s.p.asset].kind === 'vector');
    shapes = mergeNestedPieces(shapes);
    if (sel.size) { sel = new Set(shapes.map(x => x.id)); }
    if (shapes.length < 4) { msg('Elige al menos 4 piezas planas (por ejemplo todo el archivo con Cmd+A) para armarlas como caja.'); return; }
    evaluateParams(); evaluateAll();
    const pcs = shapes.map((s, i) => { const r = evalCache.get(s.id), b = r && r.bbox; return b ? { i, s, w: b.w, h: b.h, items: r.items } : null; }).filter(Boolean);
    // Las piezas que no son rectángulos (una torre, una silueta…) son adornos: no cuentan como paredes de la caja
    const fillOf = p => { const cl = p.items.flatMap(it => it.polys).filter(q => q.closed && q.pts.length >= 3); if (!cl.length) return 1; return Math.max(...cl.map(q => Math.abs(shoelace(q.pts)))) / Math.max(1e-6, p.w * p.h); };
    const ornaments = pcs.filter(p => fillOf(p) < 0.72);
    const sug = suggestFaces(pcs.length - ornaments.length >= 4 ? pcs.filter(p => !ornaments.includes(p)) : pcs);
    // El adorno se pega al lado sobre el que lo pusiste en el lienzo (el que más se le encima; si no toca ninguno, el más cercano)
    if (ornaments.length && pcs.length - ornaments.length >= 4) {
      const bbOf = p => evalCache.get(p.s.id).bbox;
      const ob = ornaments.map(bbOf), O = { x: Math.min(...ob.map(b => b.x)), y: Math.min(...ob.map(b => b.y)), x1: Math.max(...ob.map(b => b.x + b.w)), y1: Math.max(...ob.map(b => b.y + b.h)) };
      let best = null, bs = -Infinity;
      for (const p of pcs) {
        const f = (sug.get(p.i) || {}).face;
        if (!['front', 'back', 'left', 'right'].includes(f)) continue;
        const b = bbOf(p), ov = Math.max(0, Math.min(O.x1, b.x + b.w) - Math.max(O.x, b.x)) * Math.max(0, Math.min(O.y1, b.y + b.h) - Math.max(O.y, b.y));
        const d = Math.hypot((O.x + O.x1) / 2 - (b.x + b.w / 2), (O.y + O.y1) / 2 - (b.y + b.h / 2));
        const score = ov > 0 ? ov : -d;
        if (score > bs) { bs = score; best = f; }
      }
      for (const p of ornaments) sug.set(p.i, { face: 'ad_' + (best || 'left'), rot: false });
    }
    // Si las piezas ya traen su nombre (Frente, Atrás, Lado izquierdo…) y no se repiten, el nombre manda sobre el tamaño
    {
      const byName = pc => { const n = pc.s.name.toLowerCase(); return /lado izq|izquierd/.test(n) ? 'left' : /lado der|derech/.test(n) ? 'right' : /frente/.test(n) ? 'front' : /atr[aá]s/.test(n) ? 'back' : /base|fondo/.test(n) ? 'bottom' : /tapa/.test(n) ? 'top' : null; };
      const faces = pcs.map(byName), uniq = faces.every((f, i) => !f || faces.indexOf(f) === i);
      if (uniq && faces.filter(Boolean).length >= 4) pcs.forEach((pc, i) => { const cur = sug.get(pc.i); sug.set(pc.i, { face: faces[i] || 'none', rot: faces[i] ? ['front', 'back'].includes(faces[i]) ? pc.w < pc.h : cur.rot : false }); });
    }
    const tDef = vars.grosor !== undefined && vars.grosor * unitMM > 0 ? vars.grosor * unitMM : 3;
    const dialog = h('dialog', { class: 'batch-dialog imgtool-dialog', 'aria-label': 'Armar en 3D' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const status = h('p', { class: 'tip', role: 'status' });
    const tIn = h('input', { type: 'number', step: 'any', min: '0.1', value: fmt(tDef / unitMM, isInch() ? 4 : 2) });
    const styleSel = h('select', { 'aria-label': 'Tipo de unión' }, h('option', { value: 'dedos' }, 'Con dedos (las piezas miden lo mismo que la caja)'), h('option', { value: 'libro' }, 'Caja libro (placa con bisagra viva y paredes en ranuras)'), h('option', { value: 'pegada' }, 'Para pegar (las paredes van entre la base y la tapa)'), h('option', { value: 'espigas' }, 'Con espigas y ranuras (los lados y la base entran por ranuras del frente y el atrás)'));
    const rows = pcs.map(p => {
      const cv = h('canvas', { width: '90', height: '70', class: 'asm-thumb' });
      const c = cv.getContext('2d'), k = Math.min(80 / Math.max(p.w, 1), 60 / Math.max(p.h, 1));
      const b = evalCache.get(p.s.id).bbox;
      c.strokeStyle = '#2f7d4f'; c.lineWidth = 1; c.beginPath();
      for (const it of p.items) for (const pl of it.polys.filter(q => q.pts.length > 2 && q.closed)) { pl.pts.forEach(([x, y], i) => { const X = 5 + (x - b.x) * k, Y = 5 + (y - b.y) * k; i ? c.lineTo(X, Y) : c.moveTo(X, Y); }); c.closePath(); }
      c.stroke();
      const face = h('select', { 'aria-label': 'Cara' }, ...Object.entries(FACES).map(([k2, l]) => h('option', { value: k2 }, l)));
      face.value = sug.get(p.i).face;
      const rot = h('input', { type: 'checkbox' }); rot.checked = sug.get(p.i).rot;
      return { p, face, rot, el: h('div', { class: 'asm-row' }, cv, h('div', {}, h('strong', {}, p.s.name), h('div', { class: 'tip' }, `${fmt(p.w / unitMM, isInch() ? 2 : 1)} × ${fmt(p.h / unitMM, isInch() ? 2 : 1)} ${unitLabel()}`)), face, h('label', { class: 'check' }, rot, ' girar 90°')) };
    });
    // ¿Caja libro? Una pieza con bisagra viva es la placa; las piezas largas son las paredes y las chicas (cierre, adornos) no se usan
    {
      // solo piezas rectangulares cuentan como placa: los adornos (una torre con ladrillos, por ejemplo) tienen muchas rayitas parecidas a bisagra
      const named = rows.some(r => /frente|atr[aá]s|lado (izq|der)/i.test(r.p.s.name)); // si las piezas ya se llaman Frente, Atrás… no es una caja libro
      const counts = rows.map(r => named || ornaments.includes(r.p) || fillOf(r.p) < 0.85 ? 0 : hingeSlitCount(r.p.s)), best = Math.max(...counts);
      if (best >= 10) {
        const pr = rows[counts.indexOf(best)], pd = Math.min(pr.p.w, pr.p.h);
        styleSel.value = 'libro';
        // el grosor de la madera se lee del ancho de las ranuras de la placa (las de las pestañas, no los cortes finos)
        const P = localPolys(pr.p.s);
        const mns = P ? P.holes.map(hl => { const b = ptsBox(hl), dw = b.x1 - b.x0, dh = b.y1 - b.y0; return [Math.min(dw, dh), Math.max(dw, dh)]; }).filter(([mn, mx]) => mn >= 2 && mn <= 13 && mx >= 2.5 * mn).map(([mn]) => mn).sort((a2, b2) => a2 - b2) : [];
        if (mns.length >= 2) tIn.value = fmt(mns[Math.floor(mns.length / 2)] / unitMM, isInch() ? 4 : 2);
        let k2 = 0;
        for (const r of rows) {
          r.rot.checked = false;
          if (r === pr) { r.face.value = 'plate'; continue; }
          const lg = Math.max(r.p.w, r.p.h), sh = Math.min(r.p.w, r.p.h);
          r.face.value = lg >= 0.4 * pd && lg >= 2.5 * sh ? ['front', 'back', 'left', 'right'][k2++ % 4] : 'none';
        }
      }
    }
    // Para la unión con espigas: dónde quedan los lados y la base, leído de las ranuras chicas del frente
    const frontRow0 = rows.find(r => r.face.value === 'front');
    const detect = () => {
      const r = frontRow0 && evalCache.get(frontRow0.p.s.id);
      if (!r) return { inset: 3, baseY: 3 };
      const b = r.bbox, sm = r.items.flatMap(it => it.polys).filter(p => p.closed && p.pts.length >= 3).map(p => ptsBox(p.pts)).filter(q => q.x1 - q.x0 <= 8 && q.y1 - q.y0 <= 8);
      const left = sm.filter(q => q.x0 - b.x <= 15).map(q => q.x0 - b.x), bottom = sm.filter(q => b.y + b.h - q.y1 <= 15).map(q => b.y + b.h - q.y1);
      return { inset: left.length ? Math.min(...left) : 3, baseY: bottom.length ? Math.min(...bottom) : 3 };
    };
    const det0 = detect();
    const insetIn = h('input', { type: 'number', step: 'any', min: '0', value: fmt(det0.inset / unitMM, isInch() ? 3 : 1) }), baseYIn = h('input', { type: 'number', step: 'any', min: '0', value: fmt(det0.baseY / unitMM, isInch() ? 3 : 1) });
    const espRow = h('div', { class: 'nest-grid', hidden: '' }, h('label', {}, `Distancia de los lados al borde (${unitLabel()})`, insetIn), h('label', {}, `Altura de la base sobre el borde de abajo (${unitLabel()})`, baseYIn));
    styleSel.addEventListener('change', () => { espRow.hidden = styleSel.value !== 'espigas'; });
    const incIn = () => h('input', { type: 'number', step: 'any', min: '0', value: '0' });
    const iW = incIn(), iD = incIn(), iH = incIn();
    const grow = h('button', { title: 'Alarga cada pieza según su cara, sin cambiar los dedos ni las ranuras' }, 'Agrandar las piezas');
    grow.onclick = () => {
      const dW = parseFloat(iW.value) * unitMM || 0, dD = parseFloat(iD.value) * unitMM || 0, dH = parseFloat(iH.value) * unitMM || 0;
      if (!(dW > 0 || dD > 0 || dH > 0)) { status.textContent = 'Escribe cuánto sumar al ancho, al fondo o al alto.'; return; }
      evaluateParams(); evaluateAll();
      const roles = { front: [dW, dH], back: [dW, dH], left: [dD, dH], right: [dD, dH], bottom: [dW, dD], top: [dW, dD] };
      let done = 0, failed = [];
      const targets = rows.filter(r => r.face.value !== 'none').map(r => ({ r, s: r.p.s, rot: r.rot.checked, f: r.face.value }));
      // las piezas que van giradas se estiran por el otro eje
      const plan = targets.map(t => { const [a, b] = roles[t.f]; return { ...t, dx: t.rot ? b : a, dy: t.rot ? a : b }; });
      for (const pl of plan) {
        let cur = pl.s;
        evaluateParams(); evaluateAll();
        if (pl.dx > 0) { const n = stretchShape(cur, 0, pl.dx); if (n === cur) failed.push(cur.name); else { cur = n; done++; } }
        evaluateParams(); evaluateAll();
        if (pl.dy > 0) { const n = stretchShape(cur, 1, pl.dy); if (n === cur) failed.push(cur.name + ' (alto)'); else { cur = n; done++; } }
      }
      close(); checkpoint(); fullRender();
      msg(`${done} estiramiento(s) hecho(s).` + (failed.length ? ` No se pudo en: ${[...new Set(failed)].join(', ')}.` : '') + ' Vuelve a pulsar «Armar como caja en 3D…» para verla.');
    };
    const go = h('button', { class: 'primary' }, 'Armar en 3D');
    go.onclick = () => {
      const t = parseFloat(tIn.value) * unitMM;
      if (!(t > 0)) { status.textContent = 'Escribe el grosor de la madera.'; return; }
      const used = rows.filter(r => r.face.value !== 'none');
      const pick = f => used.filter(r => r.face.value === f);
      if (styleSel.value === 'libro') {
        const pl = pick('plate')[0];
        if (!pl) { status.textContent = 'Elige cuál pieza es la «Placa de caja libro».'; return; }
        const res = assembleLibro(pl.p.s, used.filter(r => r !== pl).map(r => r.p.s), t);
        if (res.err) { status.textContent = res.err; return; }
        if (res.out.length < 2) { status.textContent = 'No encontré qué ranuras le tocan a cada pared. Revisa el grosor de la madera.'; return; }
        const gid = 'o' + uid();
        for (const r of res.out) { r.s.from = { gid, name: doc.name || 'Caja libro' }; r.s.asm = { name: r.name, ax: JSON.parse(JSON.stringify(r.ax)) }; }
        for (const r of used) if (!res.out.some(o => o.s === r.p.s)) { delete r.p.s.asm; }
        doc.origins = doc.origins || {};
        doc.origins[gid] = { shape: null, asm: { name: doc.name || 'Caja libro', t, W: res.W, H: res.H, D: res.D, wall: false } };
        close(); checkpoint(); fullRender();
        open3D(gid);
        msg(`Caja libro armada: placa y ${res.out.length - 1} pared(es) en sus ranuras.` + (res.skipped.length ? ` Sin lugar: ${res.skipped.join(', ')} (revisa el grosor o márcalas «No usar»).` : ''), 12000);
        return;
      }
      const orn = used.filter(r => r.face.value.startsWith('ad_'));
      for (let q = used.length - 1; q >= 0; q--) if (orn.includes(used[q])) used.splice(q, 1);
      const dims = r => r.rot.checked ? [r.p.h, r.p.w] : [r.p.w, r.p.h];
      const fr = pick('front')[0] || pick('back')[0], sd = pick('left')[0] || pick('right')[0], bs = pick('bottom')[0];
      if (!fr || !sd || !bs) { status.textContent = 'Hace falta al menos un frente, un lado y una base.'; return; }
      const style = styleSel.value, glued = style === 'pegada', tslot = style === 'espigas', hasTop = pick('top').length > 0;
      const W = glued ? dims(bs)[0] : dims(fr)[0], Dd = glued ? dims(bs)[1] : dims(sd)[0], Hh = glued ? dims(fr)[1] + t + (hasTop ? t : 0) : dims(fr)[1];
      const m = { W, D: Dd, H: Hh, t, fingers: !glued, wall: false };
      const inset = (parseFloat(insetIn.value) || 0) * unitMM, baseY = (parseFloat(baseYIn.value) || 0) * unitMM;
      // Las piezas que hay que girar se vuelven a crear ya giradas
      const gid = 'o' + uid();
      const names = { front: 'Frente', back: 'Atrás', left: 'Lado izquierdo', right: 'Lado derecho', bottom: 'Base', top: 'Tapa' };
      for (const r of used) {
        let s = r.p.s;
        if (r.rot.checked) {
          const b = evalCache.get(s.id).bbox, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
          const polys = r.p.items.flatMap(it => it.polys.map(pl => ({ closed: pl.closed, op: it.op, pts: pl.pts.map(([x, y]) => [cx - (y - cy), cy + (x - cx)]) })));
          const o = importObject(s.name, polys, []); o.op = s.op;
          const list = listOf(s.id), at = list.indexOf(s); list.splice(at, 1, o); s = o;
        }
        const f = r.face.value, [pw, ph] = dims(r), q = { name: names[f], place: f, h: ph, w: pw };
        let ax = axesOf(m, q);
        if (tslot) {
          const bw = dims(bs)[0], bd = dims(bs)[1];
          const A = {
            front: { eu: [1, 0, 0], ev: [0, -1, 0], ew: [0, 0, 1], o: [0, Hh, 0], out: [0, 0, -1] },
            back: { eu: [-1, 0, 0], ev: [0, -1, 0], ew: [0, 0, -1], o: [W, Hh, Dd], out: [0, 0, 1] },
            left: { eu: [0, 0, 1], ev: [0, -1, 0], ew: [1, 0, 0], o: [inset, ph + baseY * 0, 0], out: [-1, 0, 0] },
            right: { eu: [0, 0, -1], ev: [0, -1, 0], ew: [-1, 0, 0], o: [W - inset, ph, Dd], out: [1, 0, 0] },
            bottom: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0], o: [(W - bw) / 2, baseY, (Dd - bd) / 2], out: [0, -1, 0] },
            top: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, -1, 0], o: [(W - bw) / 2, Hh, (Dd - bd) / 2], out: [0, 1, 0] },
          }[f];
          if (A) ax = A;
        }
        s.from = { gid, name: doc.name || 'Caja' };
        s.asm = { name: names[f], ax: JSON.parse(JSON.stringify(ax)) };
        r.done = s;
        s.name = names[f] + (pick(f).length > 1 ? ' ' + (pick(f).indexOf(r) + 1) : '');
      }
      // Adornos (la torre…): se pegan por fuera de la pared elegida, centrados y apoyados abajo
      for (const side of ['front', 'back', 'left', 'right']) {
        const grp = orn.filter(r => r.face.value === 'ad_' + side);
        if (!grp.length) continue;
        const bbs = grp.map(r => evalCache.get(r.p.s.id).bbox);
        const sx0 = Math.min(...bbs.map(b => b.x)), sy0 = Math.min(...bbs.map(b => b.y)), sx1 = Math.max(...bbs.map(b => b.x + b.w)), sy1 = Math.max(...bbs.map(b => b.y + b.h));
        const fb = side === 'front' || side === 'back', ref = fb ? fr : sd;
        // Si el adorno está sobre la pieza de esa pared en el lienzo, queda en el mismo lugar de la pared; si no, centrado y apoyado abajo
        const wr = pick(side)[0], wbb = wr && !wr.rot.checked && wr.done && evalCache.get(wr.p.s.id) && evalCache.get(wr.p.s.id).bbox;
        const onWall = wbb && Math.min(sx1, wbb.x + wbb.w) > Math.max(sx0, wbb.x) && Math.min(sy1, wbb.y + wbb.h) > Math.max(sy0, wbb.y);
        const wq = { name: 'pared', place: side, w: fb ? dims(fr)[0] : dims(sd)[0], h: dims(ref)[1] }, wax = onWall ? wr.done.asm.ax : axesOf(m, wq);
        const wallW = fb ? W : Dd, du0 = onWall ? sx0 - wbb.x : (wallW - (sx1 - sx0)) / 2, dv0 = onWall ? sy0 - wbb.y : wq.h - (sy1 - sy0);
        grp.forEach((r, k) => {
          const b = bbs[k], u = du0 + (b.x - sx0), v = dv0 + (b.y - sy0);
          const o = [0, 1, 2].map(i => wax.o[i] + wax.eu[i] * u + wax.ev[i] * v + wax.out[i] * t);
          r.p.s.from = { gid, name: doc.name || 'Caja' };
          r.p.s.asm = { name: 'Adorno', ax: { eu: wax.eu, ev: wax.ev, ew: wax.ew, o, out: wax.out } };
          r.p.s.name = 'Adorno' + (grp.length > 1 ? ' ' + (k + 1) : '');
        });
      }
      doc.origins = doc.origins || {};
      doc.origins[gid] = { shape: null, asm: { name: doc.name || 'Caja', t, W, H: Hh, D: Dd, wall: false } };
      close(); checkpoint(); fullRender();
      open3D(gid);
      msg(`Caja armada: ${fmt(W / unitMM, isInch() ? 2 : 1)} × ${fmt(Dd / unitMM, isInch() ? 2 : 1)} × ${fmt(Hh / unitMM, isInch() ? 2 : 1)} ${unitLabel()}.`);
    };
    const summary = h('p', { class: 'asm-summary', role: 'status' });
    const refresh = () => {
      const have = f => rows.some(r => r.face.value === f), n = f => rows.filter(r => r.face.value === f).length;
      const chip = (label, ok) => `<span class="asm-chip ${ok ? 'ok' : 'no'}">${ok ? '✓' : '✗'} ${label}</span>`;
      const lib = rows.some(r => r.face.value === 'plate');
      summary.innerHTML = lib ? chip('Placa de caja libro', true) + rows.filter(r => !['plate', 'none'].includes(r.face.value)).length + ' paredes'
        : chip('Frente' + (n('front') > 1 ? ' ×' + n('front') : ''), have('front')) + chip('Atrás', have('back')) + chip('Lado izq.', have('left')) + chip('Lado der.', have('right')) + chip('Base', have('bottom')) + chip('Tapa (opcional)', true).replace('✓', have('top') ? '✓' : '–');
    };
    for (const r of rows) { r.face.addEventListener('change', refresh); }
    refresh();
    const det = (title, ...kids) => h('details', { class: 'asm-more' }, h('summary', {}, title), ...kids);
    dialog.append(h('h2', {}, 'Armar la caja en 3D'),
      h('p', { class: 'tip' }, 'La app ya adivinó qué es cada pieza. Si abajo todo está en verde, pulsa «Armar en 3D».'),
      summary, status,
      h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go),
      det('Corregir qué es cada pieza', h('p', { class: 'tip' }, 'Cambia la cara de las piezas que no coincidan. Si una pieza está acostada, marca «girar 90°».'), h('div', { class: 'asm-list' }, ...rows.map(r => r.el))),
      det('Madera y tipo de unión', h('div', { class: 'nest-grid' }, h('label', {}, `Grosor de la madera (${unitLabel()})`, tIn), h('label', {}, 'Tipo de unión', styleSel)), espRow),
      det('Agrandar la caja (opcional)',
        h('p', { class: 'tip' }, 'Suma una medida a cada cara de la caja. Los dedos y las ranuras no cambian de tamaño; el contorno y el adorno crecen parejo por los dos lados.'),
        h('div', { class: 'nest-grid' }, h('label', {}, `Sumar al ancho (${unitLabel()})`, iW), h('label', {}, `Sumar al fondo (${unitLabel()})`, iD), h('label', {}, `Sumar al alto (${unitLabel()})`, iH)),
        h('div', { class: 'dialog-actions' }, grow)));
    document.body.append(dialog); dialog.showModal();
  }

  function open3D(id) {
    let gid = null;
    if (id && id.startsWith('o')) { gid = id; id = null; } // se pidió una caja desagrupada
    if (!id && !gid) {
      const is3D = s => s && ['box', 'basket', 'taper', 'cone', 'planter'].includes(s.type);
      const pick = [...sel].map(byId).find(is3D);
      const any = allShapes().find(is3D);
      id = (pick || any || {}).id;
      if (!id) { // ¿hay piezas desagrupadas que se puedan armar?
        const pc = [...sel].map(byId).find(x => x && x.asm) || allShapes().find(x => x.type === 'import' && x.asm);
        if (pc) gid = pc.from.gid;
      }
    }
    let art = false;
    if (!id && !gid) {
      evaluateParams(); evaluateAll();
      art = allShapes().some(x => !x.hidden && evalCache.has(x.id) && (evalCache.get(x.id).items || []).length);
      if (!art) { msg('La vista 3D muestra tu diseño con el grosor de la madera. Dibuja algo, importa un SVG o crea una caja con Plantillas.'); return; }
    }
    // Con una figura elegida que no es caja (un SVG, un dibujo), se ve el arte en 3D aunque haya cajas en el diseño
    if (!gid && id && [...sel].length && ![...sel].map(byId).some(x => x && ['box', 'basket', 'taper', 'cone', 'planter'].includes(x.type)) && [...sel].map(byId).some(x => x && x.type === 'import')) { id = null; art = true; }
    if (!init3D()) return;
    v3.id = id; v3.gid = gid; v3.art = art; v3.open = true; v3.lastR = null;
    $('#woodCover').closest('label').hidden = !!art || !!gid; // la «cubierta» solo existe en las cajas con cubierta
    $('#woodMain').closest('label').firstElementChild.textContent = art ? 'Tipo de madera' : 'Madera';
    $('#view3d').hidden = false;
    resize3D();
    evaluateParams();
    sizeBase = null;
    { const sh = byId(id); $('#explode').value = '0'; $('#openLid').value = sh && sh.type === 'box' && sh.p.tapa === 'libro' ? '1' : '0'; }
    setTab3D('3d');
    build3D(); build3DLeft(); build3DRight(); layout3D(); fit3D();
    cancelAnimationFrame(v3.raf);
    loop3D();
  }
  function close3D() {
    v3.open = false;
    cancelAnimationFrame(v3.raf);
    $('#view3d').hidden = true;
  }
  {
    const fill = (sel, cur) => { for (const [id, nm] of WOOD_TYPES) sel.append(h('option', { value: id }, nm)); sel.value = cur; };
    fill($('#woodMain'), woodPick.main); fill($('#woodCover'), woodPick.cover);
    const cc = $('#woodCustom');
    const onPick = () => {
      woodPick.main = $('#woodMain').value; woodPick.cover = $('#woodCover').value;
      if (cc) { woodPick.custom = parseInt(cc.value.slice(1), 16); cc.hidden = woodPick.main !== 'otro'; }
      try { localStorage.setItem(WOOD_KEY, JSON.stringify(woodPick)); } catch (e) { /* sin almacenamiento */ }
      if (v3.open) build3D();
    };
    if (cc) { cc.value = '#' + (woodPick.custom != null ? woodPick.custom : 0xdcb887).toString(16).padStart(6, '0'); cc.hidden = woodPick.main !== 'otro'; cc.addEventListener('input', onPick); }
    $('#woodMain').addEventListener('change', onPick); $('#woodCover').addEventListener('change', onPick);
  }
  $('#v3Names').classList.toggle('active', names.on3d);
  $('#v3Names').onclick = e => { names.on3d = !names.on3d; e.currentTarget.classList.toggle('active', names.on3d); if (v3.open) build3D(); };
  $('#chkNames').checked = names.on;
  $('#chkNames').onchange = e => { setNames(e.target.checked); drawCanvas(); };
  $('#v3Home').onclick = () => setCam3D('home');
  $('#v3Top').onclick = () => setCam3D('top');
  $('#v3Front').onclick = () => setCam3D('front');
  $('#v3Spin').onclick = e => { if (!v3.controls) return; v3.controls.autoRotate = !v3.controls.autoRotate; v3.controls.autoRotateSpeed = 3; e.currentTarget.classList.toggle('active', v3.controls.autoRotate); };
  $('#v3Img').onclick = saveImage3D;
  $('#btnView3d').onclick = () => open3D();
  $('#btnView3dClose').onclick = close3D;
  $('#btnView3dFit').onclick = fit3D;
  $('#explode').addEventListener('input', applyExplode);
  $('#openLid').addEventListener('input', applyExplode);
  $('#v3Tab3d').onclick = () => setTab3D('3d');
  $('#v3TabPlan').onclick = () => setTab3D('plan');

  /* ================= Render ================= */
  function liveRender() {
    evaluateParams(); drawCanvas(); refreshHints();
    const one = sel.size === 1 && byId([...sel][0]);
    if (one && one.type === 'box') { updateCompTip(one); updateFingerTip(one); }
    if (one && one.type === 'panel') updateFingerTip(one);
    if (one && (one.type === 'box' || one.type === 'taper')) updateCoverTip(one);
    if (one && one.type === 'basket') updateBasketTip(one);
    if (one && (one.type === 'taper' || one.type === 'cone' || one.type === 'planter')) updateShapeTip(one);
    if (v3.open) { build3D(); syncSizes3D(); updateDims3D(); build3DRight(); buildPlan3D(); }
  }
  function fullRender() {
    evaluateParams();
    $('#docName').value = doc.name;
    $('#unitSelect').value = doc.units;
    for (const b of document.querySelectorAll('#unitSeg button')) { const on = b.dataset.u === doc.units; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); }
    $('#stCoords').textContent = `x ${fmt(lastPointer.x / unitMM, 3)} · y ${fmt(lastPointer.y / unitMM, 3)} ${unitLabel()}`;
    drawCanvas(); buildParams(); buildInspector(); buildObjects(); buildMeasures(); refreshHints(); updateButtons(); updateSaveTplBtn();
    if (v3.open) { if (v3.art || (v3.gid ? allShapes().some(x => x.from && x.from.gid === v3.gid && x.asm) : byId(v3.id))) { build3D(); syncSizes3D(); updateDims3D(); build3DRight(); buildPlan3D(); } else close3D(); }
  }
  function updateButtons() {
    $('#btnUndo').disabled = !undoStack.length && JSON.stringify(doc) === savedState;
    $('#btnRedo').disabled = !redoStack.length;
  }

  /* ================= Eventos de la interfaz ================= */
  $('#btnNew').onclick = () => {
    if (doc.shapes.length && !confirm('¿Empezar un diseño nuevo? El actual se puede recuperar con Deshacer.')) return;
    checkpoint(); doc = newDoc(doc.units); sel.clear(); checkpoint(); fullRender(); fitView();
  };
  $('#btnOpen').onclick = () => $('#fileInput').click();
  $('#btnImport').onclick = () => $('#fileInput').click();
  $('#btnSave').onclick = saveFile;
  $('#btnSaveJson').onclick = saveJsonFile;
  $('#btnExport').onclick = () => withFonts(exportSVG);
  $('#btnExportDxf').onclick = () => withFonts(exportDXF);
  $('#btnUndo').onclick = undo;
  $('#btnRedo').onclick = redo;
  $('#btnAddParam').onclick = () => addParam();
  $('#btnMeasTwo').onclick = () => setMeasureMode('two');
  $('#btnMeasShape').onclick = () => setMeasureMode('shape');
  const clearMeasures = () => { if (!(doc.measures || []).length) return; doc.measures = []; checkpoint(); fullRender(); msg('Medidas borradas.'); };
  $('#btnMeasClear').onclick = clearMeasures;
  $('#btnMeasClear2').onclick = clearMeasures;
  $('#btnZoomIn').onclick = () => zoomCenter(1.25);
  $('#btnZoomOut').onclick = () => zoomCenter(0.8);
  $('#btnFit').onclick = fitView;
  $('#unitSelect').onchange = e => setUnits(e.target.value);
  $('#btnNodeAll').onclick = () => selectAllNodes();
  $('#btnNodeDel').onclick = () => deleteNodes();
  $('#btnNodeCut').onclick = () => scissorsSelected();
  $('#btnNodeClear').onclick = () => { nodeSel.clear(); drawCanvas(); buildInspector(); };
  $('#btnSelGroup').onclick = () => groupSel('grupo');
  $('#btnSelUngroup').onclick = ungroupSel;
  $('#btnSelDup').onclick = duplicateSel;
  $('#btnSelWeldScore').onclick = () => withFonts(weldAndScore);
  $('#btnSelWeld').onclick = () => { const t = [...sel].map(byId).find(x => x && x.type === 'text'); if (t) withFonts(() => openWeldTool(t)); };
  $('#btnSelBack').onclick = () => reorderSel('back');
  $('#btnSelFront').onclick = () => reorderSel('front');
  $('#btnSelDel').onclick = deleteSel;
  $('#chkAdd').onchange = e => { addMode = e.target.checked; };
  $('#btnPenDone').onclick = () => { penFinish(false); };
  $('#btnPenClose').onclick = () => { if (pen.nodes.length >= 3) penFinish(true); else msg('Para cerrar la forma hacen falta al menos 3 puntos.'); };
  $('#btnPenCancel').onclick = () => { penCancel(); drawOverlay(); };
  $('#unitSeg').addEventListener('click', e => { const b = e.target.closest('button[data-u]'); if (b) setUnits(b.dataset.u); });
  $('#chkSnap').onchange = e => { snap = e.target.checked; };
  $('#docName').addEventListener('input', e => { doc.name = e.target.value; });
  $('#docName').addEventListener('change', checkpoint);

  const menu = $('#menuTemplates');
  $('#btnTemplates').onclick = e => { e.stopPropagation(); if (menu.hidden) { buildUserTemplates(); syncTemplates({ silent: true }); } menu.hidden = !menu.hidden; };

  /* ----- Mis plantillas: diseños guardados en este navegador para reusarlos ----- */
  const TPL_KEY = 'evergreen-love-studio:plantillas';
  function readUserTemplates() {
    try { return JSON.parse(localStorage.getItem(TPL_KEY) || '[]'); } catch (e) { return []; }
  }
  function writeUserTemplates(list) {
    try { localStorage.setItem(TPL_KEY, JSON.stringify(list)); return true; }
    catch (e) { msg('No hay espacio en el navegador para más plantillas. Guarda el diseño como archivo (Guardar) y ábrelo cuando lo necesites.'); return false; }
  }
  function buildUserTemplates() {
    const box = $('#userTemplates');
    box.replaceChildren();
    const list = readUserTemplates();
    box.append(h('div', { class: 'menu-title' }, 'Mis plantillas'));
    if (!list.length) box.append(h('p', { class: 'menu-empty' }, 'Todavía no tienes. Abre o importa un diseño y usa "Guardar como plantilla".'));
    for (const tpl of list) {
      box.append(h('div', { class: 'menu-row' },
        h('button', { class: 'menu-item', title: 'Abrir esta plantilla', onclick: () => {
          menu.hidden = true;
          if (doc.shapes.length && !confirm(`Abrir la plantilla "${tpl.name}" reemplaza el diseño actual (puedes volver con Deshacer). ¿Continuar?`)) return;
          checkpoint();
          loadDoc(JSON.parse(JSON.stringify(tpl.doc)));
          doc.userTpl = tpl.id;   // así los cambios se guardan EN esta plantilla, no en la de fábrica
          checkpoint(); fullRender(); fitView();
          msg(`Plantilla abierta: ${tpl.name}`);
          // si trae una caja (o maceta, canasta…), se abre directo en el estudio 3D, igual que las plantillas de fábrica
          const solid = doc.shapes.find(x => ['box', 'taper', 'cone', 'basket', 'planter'].includes(x.type));
          if (solid) { sel = new Set([solid.id]); open3D(solid.id); }
        } }, ...(typeof tpl.thumbnail === 'string' && tpl.thumbnail.startsWith('data:image/svg+xml,') ? [h('img', { src: tpl.thumbnail, class: 'template-thumb', alt: '', loading: 'lazy' })] : []), h('span', {}, tpl.name)),
        h('button', { class: 'icon-btn del', title: 'Borrar esta plantilla', 'aria-label': 'Borrar ' + tpl.name, onclick: ev => {
          ev.stopPropagation();
          if (!confirm(`¿Borrar la plantilla "${tpl.name}"? Tu diseño actual no se toca.`)) return;
          writeUserTemplates(readUserTemplates().filter(x => x.id !== tpl.id));
          const dl = readDeleted(); dl[tpl.name] = new Date().toISOString(); writeDeleted(dl);
          buildUserTemplates();
          syncTemplates({ silent: true });
        } }, '×')));
    }
  }

  /* ----- Sincronizar plantillas con tu Worker de Cloudflare (gratis): mismas plantillas en todos tus aparatos ----- */
  const SYNC_KEY = 'evergreen-love-studio:sync';
  const DEL_KEY = 'evergreen-love-studio:plantillas-borradas';
  const readSync = () => { try { return JSON.parse(localStorage.getItem(SYNC_KEY) || 'null'); } catch (e) { return null; } };
  const readDeleted = () => { try { return JSON.parse(localStorage.getItem(DEL_KEY) || '{}') || {}; } catch (e) { return {}; } };
  const writeDeleted = o => { try { localStorage.setItem(DEL_KEY, JSON.stringify(o)); } catch (e) { /* sin espacio */ } };
  const syncUrl = cfg => String(cfg.url || '').trim().replace(/\/+$/, '') + '/plantillas';
  // Junta lo de aquí con lo del servidor: gana la más reciente de cada nombre; las borradas después de guardarse se quitan
  function mergeTemplates(local, remote, delLocal, delRemote) {
    const del = { ...delRemote };
    for (const [k, v] of Object.entries(delLocal)) if (!del[k] || del[k] < v) del[k] = v;
    const byName = new Map();
    for (const t of [...local, ...remote]) {
      if (!t || !t.name || !t.doc) continue;
      const cur = byName.get(t.name);
      if (!cur || String(t.date || '') > String(cur.date || '')) byName.set(t.name, t);
    }
    const out = [];
    for (const [name, t] of byName) {
      if (del[name] && del[name] >= String(t.date || '')) continue;
      out.push(t);
    }
    for (const [name, when] of Object.entries(del)) if (byName.has(name) && !out.find(t => t.name === name)) { /* borrada */ }
    return { list: out, deleted: del };
  }
  let syncing = false;
  async function syncTemplates(opts = {}) {
    const cfg = readSync();
    if (!cfg || !cfg.url || !cfg.token) { if (!opts.silent) msg('Primero configura la sincronización: Plantillas → ☁ Sincronizar plantillas…'); return false; }
    if (syncing) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { if (!opts.silent) msg('Sin internet: se sincroniza cuando vuelvas a tener conexión.'); return false; }
    syncing = true;
    try {
      const headers = { Authorization: 'Bearer ' + cfg.token };
      // con mala señal no se queda esperando: a los 12 s se deja para la próxima vez
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 12000);
      const r = await fetch(syncUrl(cfg), { headers, cache: 'no-store', signal: ctl.signal }).finally(() => clearTimeout(timer));
      if (r.status === 401) throw new Error('La clave no coincide con la del Worker.');
      if (!r.ok) throw new Error('El servicio respondió ' + r.status);
      const remote = await r.json();
      const m = mergeTemplates(readUserTemplates(), Array.isArray(remote.plantillas) ? remote.plantillas : [], readDeleted(), remote.borradas && typeof remote.borradas === 'object' ? remote.borradas : {});
      const body = JSON.stringify({ plantillas: m.list, borradas: m.deleted });
      const same = JSON.stringify({ plantillas: remote.plantillas || [], borradas: remote.borradas || {} }) === body;
      if (!same) {
        const ctl2 = new AbortController(), timer2 = setTimeout(() => ctl2.abort(), 20000);
        const p = await fetch(syncUrl(cfg), { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body, signal: ctl2.signal }).finally(() => clearTimeout(timer2));
        if (!p.ok) throw new Error('No se pudo guardar en el servicio (' + p.status + ').');
      }
      if (writeUserTemplates(m.list)) { writeDeleted(m.deleted); buildUserTemplates(); }
      localStorage.setItem(SYNC_KEY, JSON.stringify({ ...cfg, ultima: new Date().toISOString() }));
      if (!opts.silent) msg(`Sincronizado: ${m.list.length} plantilla(s) en este aparato y en tu nube.`);
      return true;
    } catch (err) {
      if (!opts.silent) msg('No se pudo sincronizar' + (err && err.name === 'AbortError' ? ' (la conexión tardó demasiado)' : ': ' + (err.message || err)) + '. Tus plantillas siguen aquí y se sincronizan cuando haya conexión.');
      return false;
    } finally { syncing = false; }
  }
  function openSyncDialog() {
    const cfg = readSync() || {};
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-labelledby': 'syncTitle' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const url = h('input', { type: 'url', placeholder: 'https://evergreen-sync.TU-NOMBRE.workers.dev', value: cfg.url || '', autocomplete: 'off', spellcheck: 'false' });
    const token = h('input', { type: 'password', placeholder: 'La clave que pusiste en SYNC_TOKEN', value: cfg.token || '', autocomplete: 'off' });
    const status = h('p', { class: 'tip', role: 'status' }, cfg.url ? `Conectado. Última sincronización: ${cfg.ultima ? new Date(cfg.ultima).toLocaleString() : 'todavía no'}.` : 'Todavía no está configurado.');
    const save = h('button', { class: 'primary' }, 'Guardar y sincronizar ahora');
    save.onclick = async () => {
      const u = url.value.trim(), t = token.value.trim();
      if (!(/^https:\/\//i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(u)) || !t) { status.textContent = 'Escribe la dirección completa (empieza con https://) y la clave.'; return; }
      localStorage.setItem(SYNC_KEY, JSON.stringify({ url: u, token: t }));
      status.textContent = 'Sincronizando…';
      const ok = await syncTemplates({ silent: true });
      status.textContent = ok ? 'Listo: las plantillas ya se sincronizan solas en este aparato.' : 'No se pudo conectar. Revisa la dirección y la clave (deben ser las de tu Worker).';
      if (ok) msg('Sincronización lista.');
    };
    const off = h('button', {}, 'Desconectar este aparato');
    off.onclick = () => { localStorage.removeItem(SYNC_KEY); status.textContent = 'Desconectado. Tus plantillas siguen aquí, pero ya no se sincronizan.'; };
    dialog.append(h('h2', { id: 'syncTitle' }, '☁ Sincronizar plantillas'),
      h('p', {}, 'Tus plantillas guardadas se suben a tu Worker de Cloudflare (gratis) y se bajan en cada aparato donde pongas la misma dirección y clave.'),
      h('label', {}, 'Dirección de tu Worker', url), h('label', {}, 'Clave de sincronización', token), status,
      h('div', { class: 'dialog-actions' }, off, h('button', { onclick: close }, 'Cerrar'), save));
    document.body.append(dialog);
    dialog.showModal();
  }

  // Pasar tus plantillas a otro aparato (por ejemplo del Mac al iPad): se exportan a un archivo y se importan allá
  function exportUserTemplates() {
    const list = readUserTemplates();
    if (!list.length) { msg('Todavía no tienes plantillas guardadas para exportar.'); return; }
    download('mis-plantillas-evergreen.json', JSON.stringify({ app: 'evergreen-plantillas', version: 1, date: new Date().toISOString(), plantillas: list }), 'application/json');
    msg(`${list.length} plantilla(s) exportadas a «mis-plantillas-evergreen.json». Pásalo al otro aparato (AirDrop o iCloud) y ahí usa Plantillas → Importar plantillas.`);
  }
  function importUserTemplatesData(obj) {
    if (!obj || obj.app !== 'evergreen-plantillas' || !Array.isArray(obj.plantillas)) throw new Error('formato');
    const list = readUserTemplates();
    let added = 0, updated = 0;
    for (const t of obj.plantillas) {
      if (!t || !t.name || !t.doc || !Array.isArray(t.doc.shapes)) continue;
      const i = list.findIndex(x => x.name === t.name);
      const entry = { id: i >= 0 ? list[i].id : uid(), name: String(t.name), thumbnail: typeof t.thumbnail === 'string' ? t.thumbnail : '', date: t.date || new Date().toISOString(), doc: t.doc };
      if (i >= 0) { list[i] = entry; updated++; } else { list.push(entry); added++; }
    }
    if (!(added || updated)) { msg('Ese archivo no trae plantillas.'); return; }
    if (writeUserTemplates(list)) { buildUserTemplates(); msg(`Plantillas importadas: ${added} nueva(s)` + (updated ? `, ${updated} actualizada(s)` : '') + '. Están en Plantillas → Mis plantillas.'); }
  }
  $('#btnSyncTemplates').onclick = e => { e.stopPropagation(); menu.hidden = true; openSyncDialog(); };
  $('#btnExportTemplates').onclick = e => { e.stopPropagation(); menu.hidden = true; exportUserTemplates(); };
  $('#btnImportTemplates').onclick = e => {
    e.stopPropagation(); menu.hidden = true;
    const input = h('input', { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', async () => {
      const f = input.files[0]; if (!f) return;
      try { importUserTemplatesData(JSON.parse(await f.text())); } catch (err) { msg('Ese archivo no es de plantillas de Evergreen.'); }
    });
    input.click();
  };
  function saveUserTemplate(name, same) {
    const list = readUserTemplates();
    evaluateParams(); evaluateAll();
    const thumbItems = [...evalCache.values()].flatMap(r => r.items);
    const thumbBox = bboxOfItems(thumbItems);
    let thumbnail = '';
    if (thumbBox) {
      const thumb = svgEl('svg', { xmlns: NS, viewBox: `${thumbBox.x - 2} ${thumbBox.y - 2} ${thumbBox.w + 4} ${thumbBox.h + 4}`, width: 180, height: 100 });
      renderItems(thumbItems, thumb, '', false);
      thumb.querySelectorAll('path').forEach(e => { e.setAttribute('fill', 'none'); e.setAttribute('stroke', '#2f7d4f'); e.setAttribute('stroke-width', '1'); });
      thumb.querySelectorAll('text').forEach(e => e.setAttribute('fill', '#1d2a21'));
      thumbnail = 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(thumb));
    }
    const id = same ? same.id : uid();
    const copy = JSON.parse(JSON.stringify({ ...doc, name })); delete copy.userTpl;
    const entry = { id, name, thumbnail, date: new Date().toISOString(), doc: copy };
    const next = same ? list.map(x => x.id === same.id ? entry : x) : [...list, entry];
    if (!writeUserTemplates(next)) return false;
    doc.userTpl = id;
    const dl = readDeleted(); if (dl[name]) { delete dl[name]; writeDeleted(dl); }
    syncTemplates({ silent: true });
    buildUserTemplates(); updateSaveTplBtn();
    return true;
  }
  const currentUserTpl = () => doc.userTpl ? readUserTemplates().find(x => x.id === doc.userTpl) : null;
  // «Guardar cambios en la plantilla»: sobrescribe la plantilla que abriste, sin preguntar el nombre
  function saveChangesToTemplate() {
    const t = currentUserTpl();
    if (!t) return;
    if (saveUserTemplate(t.name, t)) msg(`Cambios guardados en la plantilla "${t.name}".`);
  }
  function updateSaveTplBtn() {
    const b = $('#btnUpdateTemplate'), top = $('#btnTplSave'), t = currentUserTpl();
    if (b) { b.hidden = !t; if (t) b.textContent = `💾 Guardar cambios en «${t.name}»`; }
    if (top) { top.hidden = !t; if (t) top.title = `Guarda lo que cambiaste dentro de tu plantilla «${t.name}»`; }
  }
  $('#btnTplSave').onclick = saveChangesToTemplate;
  $('#btnUpdateTemplate').onclick = e => { e.stopPropagation(); menu.hidden = true; saveChangesToTemplate(); };
  $('#btnSaveTemplate').onclick = e => {
    e.stopPropagation();
    menu.hidden = true;
    if (!doc.shapes.length) { msg('El diseño está vacío: primero abre, importa o dibuja algo.'); return; }
    const cur = currentUserTpl();
    const name = (prompt('Nombre de la plantilla:', cur ? cur.name : doc.name || 'Mi plantilla') || '').trim();
    if (!name) return;
    const same = readUserTemplates().find(x => x.name === name);
    if (same && !confirm(`Ya tienes una plantilla "${name}". ¿Reemplazarla?`)) return;
    if (saveUserTemplate(name, same)) msg(`Plantilla guardada: "${name}". Está en Plantillas → Mis plantillas.`);
  };
  $('#btnTemplates') && $('#btnTemplates').addEventListener('click', updateSaveTplBtn);
  document.addEventListener('click', () => { menu.hidden = true; });
  // Abre una plantilla (reemplaza el diseño); las cajas y figuras 3D se abren directo en el estudio 3D
  function loadTemplate(key) {
    if (!TEMPLATES[key]) return;
    if (doc.shapes.length && !confirm('La plantilla reemplaza el diseño actual (puedes volver con Deshacer). ¿Continuar?')) return;
    checkpoint();
    doc = TEMPLATES[key](doc.units, doc.sheet);
    doc.template = key; delete doc.userTpl;
    sel.clear(); checkpoint(); fullRender(); fitView();
    if (key === 'building') { try { buildingFinish(); const pc = allShapes().find(x => x.type === 'import' && x.asm && x.from); if (pc) { open3D(pc.from.gid); setCam3D('home'); } } catch (e) { console.error(e); } }
    if (key === 'domino-4') { try { dominoTallFinish(); const pc = allShapes().find(x => x.type === 'import' && x.asm && x.from); if (pc) { open3D(pc.from.gid); setCam3D('home'); } } catch (e) { console.error(e); } }
    if (key === 'domino-3') { try { dominoWaveFront(); const pc = allShapes().find(x => x.type === 'import' && x.asm && x.from); if (pc) { open3D(pc.from.gid); setCam3D('home'); } } catch (e) { console.error(e); } }
    const solid = doc.shapes.find(x => ['box', 'taper', 'cone', 'basket', 'planter'].includes(x.type));
    if (solid) { sel = new Set([solid.id]); open3D(solid.id); setCam3D('home'); }   // siempre en vista inclinada, aunque la sesión anterior se haya quedado de frente
  }
  // Antes de crear una caja de dominó se eligen los números de cada ficha
  function openDominoDialog(key) {
    const variant = +key.split('-')[1], cur = (dominoNums[variant] && dominoNums[variant].length === DOMINO_DEFAULTS[variant].length ? dominoNums[variant] : DOMINO_DEFAULTS[variant]);
    const dialog = h('dialog', { class: 'batch-dialog', 'aria-label': 'Números de los dominós' });
    const close = () => { dialog.close(); dialog.remove(); };
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    const sel6 = v => { const e = h('select', {}, ...[0, 1, 2, 3, 4, 5, 6].map(n => h('option', { value: String(n) }, String(n)))); e.value = String(v); return e; };
    const rows = cur.map((pr, i) => { const a = sel6(pr[0]), b = sel6(pr[1]); return { a, b, el: h('div', { class: 'cw-row', style: 'flex-direction:row;align-items:center;gap:10px' }, h('span', { style: 'min-width:90px' }, 'Ficha ' + (i + 1)), a, h('span', {}, '|'), b) }; });
    const go = h('button', { class: 'primary' }, 'Crear la caja');
    go.onclick = () => {
      dominoNums[variant] = rows.map(r => [+r.a.value, +r.b.value]);
      try { localStorage.setItem('evergreen-love-studio:dominos', JSON.stringify(dominoNums)); } catch (e) { }
      close(); loadTemplate(key);
    };
    dialog.append(h('h2', {}, 'Números de los dominós'), h('p', { class: 'tip' }, 'Elige el número de puntos de cada mitad de las fichas (0 a 6). Se graban en el frente y se cortan aparte con sus puntos calados.'),
      h('div', { class: 'cw-form' }, ...rows.map(r => r.el)), h('div', { class: 'dialog-actions' }, h('button', { onclick: close }, 'Cancelar'), go));
    document.body.append(dialog); dialog.showModal();
  }
  menu.addEventListener('click', e => {
    const b = e.target.closest('[data-template]');
    if (!b || !TEMPLATES[b.dataset.template]) return;
    if (b.dataset.template === 'ingenieria') { menu.hidden = true; openIngenieriaDialog(); return; }
    if (/^domino-\d$/.test(b.dataset.template)) { menu.hidden = true; openDominoDialog(b.dataset.template); return; }
    loadTemplate(b.dataset.template);
  });

  // Caja cónica en pulgadas: base 5.5", boca 6.5" (alto y grosor se cambian en Parámetros)
  TEMPLATES['taper-55-65'] = (units, sheet) => {
    const d = taperTemplate('in', sheet);
    d.name = 'Caja cónica 5.5″ → 6.5″';
    const set = { ancho: '5.5', largo: '5.5', ancho_arriba: '6.5', largo_arriba: '6.5', alto: '4', grosor: '0.118', dedo: '0.4', kerf: '0.004', sep: '0.2' };
    for (const p of d.params) if (set[p.name]) p.expr = set[p.name];
    return d;
  };

  TEMPLATES['names-batch'] = (units, sheet) => {
    const d = newDoc(units); d.name = 'Etiquetas personalizadas'; d.sheet = { ...sheet };
    const u = UNIT_MM[units] || 1, v = n => String(n / u);
    d.shapes = [
      { id: uid(), type: 'rect', name: 'Base de etiqueta', op: 'corte', p: { x: '0', y: '0', w: v(75), h: v(25), r: v(3), rot: '0' } },
      { id: uid(), type: 'circle', name: 'Agujero', op: 'corte', p: { x: v(5), y: v(12.5), d: v(3), rot: '0' } },
      { id: uid(), type: 'text', name: 'Nombre personalizable', op: 'grabado', p: { x: v(12), y: v(15), tam: v(7), texto: '{{nombre}}', rot: '0' } }
    ]; return d;
  };

  const TOOL_KEYS = { m: 'measure', v: 'select', h: 'hand', r: 'rect', c: 'circle', p: 'polygon', l: 'line', n: 'pen', t: 'text', f: 'panel', b: 'hinge', k: 'box' };
  document.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]')) return;
    const inField = e.target.matches && e.target.matches('input, textarea, select');
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && k === 's') { e.preventDefault(); saveFile(); return; }
    if (mod && k === 'o') { e.preventDefault(); $('#fileInput').click(); return; }
    if (inField) return;
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); redo(); return; }
    if (mod && k === 'd') { e.preventDefault(); duplicateSel(); return; }
    if (mod && (k === ']' || k === '}')) { e.preventDefault(); reorderSel(e.shiftKey ? 'front' : 'forward'); return; }
    if (mod && (k === '[' || k === '{')) { e.preventDefault(); reorderSel(e.shiftKey ? 'back' : 'backward'); return; }
    if (mod && k === 'c') { e.preventDefault(); copySel(false); return; }
    if (mod && k === 'x') { e.preventDefault(); copySel(true); return; }
    if (mod && k === 'g') { e.preventDefault(); e.shiftKey ? ungroupSel() : groupSel('grupo'); return; }
    if (mod && k === 'a' && anyEditable()) { e.preventDefault(); selectAllNodes(); return; }
    if (mod && k === 'a') { e.preventDefault(); sel = new Set(doc.shapes.map(s => s.id)); buildInspector(); buildObjects(); drawCanvas(); return; }
    if (mod) return;
    if (tool === 'pen') {
      if (e.key === 'Enter') { e.preventDefault(); penFinish(false); return; }
      if (e.key === 'Escape' && pen.nodes.length) { e.preventDefault(); penCancel(); drawOverlay(); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && pen.nodes.length) { e.preventDefault(); pen.nodes.pop(); drawOverlay(); return; }
    }
    if (nodeSel.size && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); deleteNodes(); return; }
    if (nodeSel.size && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const fine = isInch() ? 0.005 * 25.4 : 0.1, st = e.shiftKey ? gridMM() : fine, dv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      nudgeNodes(dv[0] * st, dv[1] * st); return;
    }
    if (!nodeSel.size && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) && [...sel].some(id => nodeShow.has(id))) {
      e.preventDefault(); msg('Haz clic en un punto para elegirlo y muévelo con las flechas (con los puntos visibles, las flechas ya no mueven toda la figura).'); return;
    }
    if (e.key === 'Escape' && scissorsOn) { scissorsOn = false; svg.style.cursor = ''; buildInspector(); msg('Tijera desactivada.'); return; }
    if (e.key === 'Escape' && (nodeSel.size || nodeShow.size)) {
      if (nodeSel.size) nodeSel.clear(); else { nodeShow.clear(); nodeHover = null; svg.style.cursor = ''; msg('Puntos ocultos.'); }
      drawCanvas(); return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSel(); return; }
    if (e.key === ' ') { e.preventDefault(); spaceDown = true; stage.classList.add('panning'); return; }
    if (e.key === 'Escape' && v3.open) { close3D(); return; }
    if (e.key === 'Escape' && tool === 'measure' && meas.a) { meas.a = null; drawOverlay(); return; }
    if (e.key === 'Escape') {
      // Si estaba editando dentro de un grupo, vuelve a seleccionar el grupo
      const one = sel.size === 1 && byId([...sel][0]);
      const par = one && parentOf(one.id);
      sel = par ? new Set([par.id]) : new Set();
      setTool('select'); fullRender(); return;
    }
    if (e.key === '0') { fitView(); return; }
    if (e.key === '+' || e.key === '=') { zoomCenter(1.25); return; }
    if (e.key === '-') { zoomCenter(0.8); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[e.key] && sel.size) {
      e.preventDefault();
      const st = e.shiftKey ? 10 : 1;
      nudge(arrows[e.key][0] * st * gridMM(), arrows[e.key][1] * st * gridMM());
      return;
    }
    if (TOOL_KEYS[k]) setTool(TOOL_KEYS[k]);
  });
  document.addEventListener('keyup', e => {
    if (e.key === ' ') { spaceDown = false; if (!drag) stage.classList.remove('panning'); }
  });

  new ResizeObserver(() => drawCanvas()).observe(stage);
  // Flecha para esconder / mostrar el panel de la derecha (Parámetros, Propiedades, Objetos); se recuerda en este aparato
  {
    const main = document.querySelector('.main'), btn = $('#btnSideToggle'), KEY = 'evergreen-love-studio:panel-oculto';
    const setSide = hidden => {
      main.classList.toggle('side-hidden', hidden);
      btn.textContent = hidden ? '◀' : '▶';
      btn.setAttribute('aria-expanded', String(!hidden));
      btn.title = hidden ? 'Mostrar el panel de Parámetros y Propiedades' : 'Esconder el panel y dar más espacio al lienzo';
      try { localStorage.setItem(KEY, hidden ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
      requestAnimationFrame(() => { drawCanvas(); if (v3.open) { resize3D(); } });
    };
    btn.onclick = () => setSide(!main.classList.contains('side-hidden'));
    let saved = false; try { saved = localStorage.getItem(KEY) === '1'; } catch (e) { /* ninguno */ }
    if (saved) setSide(true);
  }

  /* ================= Inicio ================= */
  let restored = false;
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { loadDoc(JSON.parse(raw)); restored = true; }
  } catch (e) { /* sin datos guardados */ }
  if (!restored) { let pu = 'mm'; try { pu = localStorage.getItem(UNITS_KEY) === 'in' ? 'in' : 'mm'; } catch (e) { /* mm */ } doc = boxTemplate('dedos', pu); }
  if (!CL) setTimeout(() => msg('Aviso: falta lib/clipper.js; unir, restar y contorno no estarán disponibles.'), 500);
  savedState = JSON.stringify(doc);
  setTimeout(() => syncTemplates({ silent: true }), 1500);
  window.addEventListener('online', () => syncTemplates({ silent: true }));
  // Lo que guardaste en otro aparato llega solo: al volver a la página (cambiar de app en la iPad) y cada 2 minutos mientras está abierta
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncTemplates({ silent: true }); });
  setInterval(() => { if (document.visibilityState === 'visible') syncTemplates({ silent: true }); }, 120000);
  setTool('select');
  fullRender();
  fitView();
})();
