#!/usr/bin/env node
/**
 * generar-productos.js v3.0
 *
 * Genera los HTML estáticos de /productos a partir de:
 *   - templates/producto.html   (plantilla con tokens __ASI__)
 *   - components/header.html    (se inserta físicamente, no por fetch)
 *   - components/footer.html    (idem)
 *   - data/productos.json       (datos reales de cada producto)
 *
 * Uso:
 *   node scripts/generar-productos.js                → genera TODOS los productos de data/productos.json
 *   node scripts/generar-productos.js --slug=caldo... → genera solo un producto (para pruebas)
 *   node scripts/generar-productos.js --test          → genera solo los productos marcados "test": true
 *
 * No inventa datos: si a un producto le falta un campo obligatorio,
 * el script se detiene y avisa cuál falta y en qué producto, en vez
 * de rellenarlo con un valor por defecto.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TEMPLATE_PATH = path.join(ROOT, 'templates', 'producto.html');
const HEADER_PATH = path.join(ROOT, 'components', 'header.html');
const FOOTER_PATH = path.join(ROOT, 'components', 'footer.html');
const DATA_PATH = path.join(ROOT, 'data', 'productos.json');
const OUTPUT_DIR = path.join(ROOT, 'productos');
const PRODUCTS_DATA_PATH = path.join(ROOT, 'products-data.js');
const PRODUCT_SLUGS_PATH = path.join(ROOT, 'product-slugs.js');
const SITEMAP_PATH = path.join(ROOT, 'sitemap.xml');

const SITE_URL = 'https://www.patasycaos.cl';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Conserva los saltos de línea introducidos en el administrador sin permitir HTML.
// Los saltos dobles separan párrafos y los simples permiten listas de ingredientes.
function escapeHtmlConSaltos(str) {
  return escapeHtml(str).replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
}

function leer(rutaAbs) {
  if (!fs.existsSync(rutaAbs)) {
    throw new Error(`Falta el archivo requerido: ${rutaAbs}`);
  }
  return fs.readFileSync(rutaAbs, 'utf-8');
}

const CAMPOS_OBLIGATORIOS = [
  'slug', 'nombre', 'seoTitle', 'seoDescription', 'precio', 'precioDisplay',
  'categoria', 'sku', 'imagenes', 'caracteristicas'
];


function construirEtiquetaProducto(p) {
  const categoria = String(p.categoria || '').trim();
  const audience = String(p.audience || '')
    .trim()
    .replace(/^Para\s+/i, '');

  return [categoria, audience].filter(Boolean).join(' · ');
}

function normalizarProducto(p) {
  const precio = Number(p.precio ?? p.precioNum);
  const precioDisplay =
    String(p.precioDisplay || p.precioTexto || '').trim() ||
    (Number.isFinite(precio) && precio > 0
      ? '$' + Math.round(precio).toLocaleString('es-CL')
      : '');

  return {
    ...p,
    precio,
    precioNum: Number.isFinite(Number(p.precioNum)) ? Number(p.precioNum) : precio,
    precioDisplay,
    precioTexto: String(p.precioTexto || '').trim() || precioDisplay,
    etiquetaProducto:
      (typeof p.etiquetaProducto === 'string'
        ? p.etiquetaProducto.trim()
        : '') || construirEtiquetaProducto(p),
    imagenes: Array.isArray(p.imagenes)
      ? p.imagenes.map(normalizarImagen).filter(Boolean)
      : [],
    caracteristicas: Array.isArray(p.caracteristicas)
      ? p.caracteristicas.map(item => String(item).trim()).filter(Boolean)
      : []
  };
}

function validarProducto(p) {
  const faltantes = CAMPOS_OBLIGATORIOS.filter(campo => {
    const v = p[campo];
    if (Array.isArray(v)) return v.length === 0;
    return v === undefined || v === null || v === '';
  });

  if (faltantes.length) {
    throw new Error(
      `Producto "${p.slug || '(sin slug)'}" no tiene los campos: ${faltantes.join(', ')}. ` +
      `No se genera nada inventado — corrige data/productos.json.`
    );
  }

  const precio = Number(p.precio);
  if (!Number.isFinite(precio) || precio <= 0) {
    throw new Error(`Producto "${p.slug}" tiene un precio inválido.`);
  }

  if (!Array.isArray(p.imagenes) || !p.imagenes.every(img => typeof img === 'string' && img.trim())) {
    throw new Error(`Producto "${p.slug}" tiene imágenes inválidas.`);
  }

  if (!Array.isArray(p.caracteristicas) || !p.caracteristicas.every(item => typeof item === 'string' && item.trim())) {
    throw new Error(`Producto "${p.slug}" tiene características inválidas.`);
  }
}

function construirThumbs(p) {
  // La ficha original (caldo-de-huesos) siempre renderiza la tira de
  // miniaturas, incluso con una sola imagen — se replica igual aquí.
  if (!p.imagenes || p.imagenes.length === 0) return '';
  return `<div class="product-thumbs">` +
    p.imagenes.map(img =>
      `<img alt="${escapeHtml(p.nombre)}" loading="lazy" onclick="changeProductImage(this)" src="${normalizarImagen(img)}">`
    ).join('') +
    `</div>`;
}

function construirTabs(p) {
  const caracteristicasHtml = `<ul>${p.caracteristicas.map(c => `<li>${escapeHtml(c)}</li>`).join('')}</ul>`;
  const tituloTab0 = escapeHtml(p.caracTitulo || 'Características');

  const tieneIngredientes = !!(p.ingredientes && p.ingredientes.trim());

  let nav = `<button aria-controls="product-panel-0" aria-selected="true" class="product-tab-btn activo" id="product-tab-0" onclick="switchProductTab(this)" role="tab" type="button">${tituloTab0}</button>`;
  let panels = `<div aria-labelledby="product-tab-0" class="product-tab-panel activo" id="product-panel-0" role="tabpanel">${caracteristicasHtml}</div>`;

  if (tieneIngredientes) {
    nav += `<button aria-controls="product-panel-1" aria-selected="false" class="product-tab-btn" id="product-tab-1" onclick="switchProductTab(this)" role="tab" type="button">Ingredientes</button>`;
    panels += `<div aria-labelledby="product-tab-1" class="product-tab-panel" id="product-panel-1" role="tabpanel"><p>${escapeHtmlConSaltos(p.ingredientes)}</p></div>`;
  }
  // Si no hay ingredientes, la pestaña simplemente no se genera (oculta), tal como se pidió.

  return { nav, panels };
}

function construirJsonLd(p) {
  const imagenNormalizada = normalizarImagen(p.imagenes[0]);
  const imagenAbsoluta = imagenNormalizada.startsWith('http')
    ? imagenNormalizada
    : `${SITE_URL}${imagenNormalizada}`;

  const skuValido = String(p.sku || p.slug)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',

    name: p.nombre,
    description: p.seoDescription,
    image: [imagenAbsoluta],

    sku: skuValido,
    category: p.categoria,

    brand: p.marca
      ? {
          '@type': 'Brand',
          name: p.marca
        }
      : undefined,

    offers: {
      '@type': 'Offer',
      url: `${SITE_URL}/productos/${p.slug}`,
      priceCurrency: 'CLP',
      price: String(p.precio),

      itemCondition: 'https://schema.org/NewCondition',
      availability:
        p.disponible === false
          ? 'https://schema.org/OutOfStock'
          : 'https://schema.org/InStock'
    }
  };

  if (p.variantes?.length) {
    data.offers = p.variantes.map(v => ({
      '@type':'Offer',url:`${SITE_URL}/productos/${p.slug}`,priceCurrency:'CLP',
      price:String(v.precioNum),name:v.label,itemCondition:'https://schema.org/NewCondition'
    }));
  }
  return JSON.stringify(data);
}

function generarHtml(p, plantilla, headerHtml, footerHtml) {
  const canonical = `${SITE_URL}/productos/${p.slug}`;
  const imagenPrincipal = normalizarImagen(p.imagenes[0]);
  const imagenAbsoluta = imagenPrincipal.startsWith('http') ? imagenPrincipal : `${SITE_URL}${imagenPrincipal}`;
  const { nav, panels } = construirTabs(p);

  // El stock usa un identificador estable. Si el producto define stockId,
  // se usa ese valor; si no, se mantiene compatibilidad con los SKU actuales.
  const stockId = String(p.stockId || p.sku || p.slug).trim();
  const variantes = Array.isArray(p.variantes) ? p.variantes : [];
  const opciones = variantes.map(v => ({
    label:v.label, id:v.stockId, stockId:v.stockId, name:p.nombre+' — '+v.label,
    price:v.precioNum, img:normalizarImagen(v.imagenes[0]), tallaEnvio:v.tallaEnvio,
    descripcion:v.descripcion, caracteristicas:v.caracteristicas
  }));
  const inicial = opciones[0];
  const currentProductJs = inicial
    ? `const CURRENT_PRODUCT=${JSON.stringify({id:inicial.id,stockId:inicial.stockId,name:inicial.name,price:inicial.price,img:inicial.img,tallaEnvio:inicial.tallaEnvio}).replace(/</g,'\\u003c')};\nconst CURRENT_PRODUCT_VARIANTS=${JSON.stringify(opciones).replace(/</g,'\\u003c')};`
    : `const CURRENT_PRODUCT={id:${JSON.stringify(stockId)},name:${JSON.stringify(p.nombre)},price:${p.precio},img:${JSON.stringify(imagenPrincipal)}};`;
  const selector = opciones.length ? `<fieldset class="pac-formatos" id="pac-formatos"><legend>Formato</legend><div class="pac-formatos-opciones">${opciones.map((v,i)=>`<button type="button" class="pac-formato-btn${i===0?' activo':''}" data-formato-index="${i}" aria-pressed="${i===0?'true':'false'}">${escapeHtml(v.label)}</button>`).join('')}</div></fieldset>` : '';

  const reemplazos = {
    '__SEO_TITLE__': escapeHtml(p.seoTitle),
    '__SEO_DESCRIPTION__': escapeHtml(p.seoDescription),
    '__CANONICAL_URL__': canonical,
    '__OG_TITLE__': escapeHtml(p.nombre),
    '__OG_IMAGE__': imagenAbsoluta,
    '__JSONLD__': construirJsonLd(p),
    '__HEADER__': headerHtml,
    '__FOOTER__': footerHtml,
    '__BREADCRUMB_NOMBRE__': escapeHtml(p.nombre),
    '__GALLERY_ALT__': escapeHtml(p.nombre),
    '__GALLERY_MAIN_IMG__': imagenPrincipal,
    '__THUMBS_HTML__': construirThumbs(p),
    '__PRODUCT_TAG__': escapeHtml(p.etiquetaProducto || ''),
    '__PRODUCT_NAME__': escapeHtml(p.nombre),
    '__PRODUCT_PRICE_DISPLAY__': escapeHtml(p.precioDisplay),
    '__PRODUCT_VARIANTS_HTML__': selector,
    '__PRODUCT_DESCRIPTION__': escapeHtmlConSaltos(p.descripcion || p.seoDescription),
    '__TABS_NAV_HTML__': nav,
    '__TABS_PANELS_HTML__': panels,
    '__CURRENT_PRODUCT_JS__': currentProductJs,
    '__VIEW_ITEM_CATEGORY__': p.categoria
  };

  let html = plantilla;
  for (const [token, valor] of Object.entries(reemplazos)) {
    html = html.split(token).join(valor);
  }

  const tokensRestantes = html.match(/__[A-Z_]+__/g);
  if (tokensRestantes) {
    throw new Error(`Quedaron tokens sin reemplazar en "${p.slug}": ${tokensRestantes.join(', ')}`);
  }

  return html;
}


function normalizarImagen(img) {
  if (!img) return '';
  return String(img).startsWith('/') || String(img).startsWith('http')
    ? String(img)
    : '/' + String(img);
}

// Agrupa exclusivamente las filas que declaran un grupo de variantes.
function agruparProductosPublicos(items) {
  const publicos = [], grupos = new Map();
  for (const p of items) {
    if (!p.grupoVariante) { publicos.push(p); continue; }
    let ficha = grupos.get(p.grupoVariante);
    if (!ficha) {
      ficha = {...p, sku:p.grupoVariante, stockId:p.grupoVariante,
        nombre:p.nombrePublico, slug:p.slugPublico, variantes:[]};
      grupos.set(p.grupoVariante, ficha);
      publicos.push(ficha);
    }
    ficha.variantes.push({
      label:p.labelVariante, sku:p.sku, stockId:p.stockId || p.sku,
      precioNum:Number(p.precio ?? p.precioNum), precioDisplay:p.precioDisplay,
      precio:p.precioDisplay, imagenes:p.imagenes, placeholders:p.placeholders || ['🐾'],
      descripcion:p.descripcion, caracteristicas:p.caracteristicas, tallaEnvio:p.tallaEnvio
    });
  }
  return publicos;
}

function construirCatalogoFrontend(productos) {
  const catalogo = {};
  for (const p of productos) {
    const stockId = String(p.stockId || p.sku || p.slug).trim();
    catalogo[stockId] = {
      nombre: p.nombre,
      precio: p.precioDisplay || p.precioTexto || `$${Number(p.precio).toLocaleString('es-CL')}`,
      precioNum: Number(p.precio),
      audience: p.audience || '',
      categoria: p.categoria || '',
      marca: p.marca || '',
      tagline: p.tagline || '',
      descripcion: p.descripcion || p.seoDescription || '',
      caracTitulo: p.caracTitulo || 'Características',
      caracteristicas: Array.isArray(p.caracteristicas) ? p.caracteristicas : [],
      ingredientes: p.ingredientes || '',
      imagenes: (p.imagenes || []).map(img => {
        const normalizada = normalizarImagen(img);
        return normalizada.startsWith('/') ? normalizada.slice(1) : normalizada;
      }),
      placeholders: Array.isArray(p.placeholders) && p.placeholders.length
        ? p.placeholders
        : (p.imagenes || []).map(() => p.emoji || '🐾'),
      ahorro: p.ahorro || undefined,
      cyber: p.cyber || undefined,
      ...(p.grupoVariante ? {slug:p.slug, proseriesPeso:true, variantes:p.variantes.map(v=>({...v,imagenes:v.imagenes.map(normalizarImagen)}))} : {})
    };
  }
  return catalogo;
}

function construirMapaSlugs(productos) {
  const mapa = Object.fromEntries(productos.map(p => [String(p.stockId || p.sku || p.slug).trim(), p.slug]));
  for (const p of productos) for (const v of p.variantes || []) mapa[v.stockId] = p.slug;
  return mapa;
}

function escribirJsGlobal(ruta, nombreGlobal, valor) {
  let contenido =
    `// Generado automáticamente desde data/productos.json. No editar a mano.\n` +
    `const ${nombreGlobal} = ${JSON.stringify(valor, null, 2)};\n` +
    `if (typeof window !== 'undefined') window.${nombreGlobal} = ${nombreGlobal};\n`;
  if (nombreGlobal === 'productos') contenido += `\nfor (const ficha of Object.values(productos)) {\n  if (!ficha.proseriesPeso) continue;\n  for (const v of ficha.variantes) Object.defineProperty(productos,v.stockId,{value:{...ficha,...v,nombre:ficha.nombre+' — '+v.label,variantes:undefined},enumerable:false,configurable:true,writable:true});\n}\n`;
  fs.writeFileSync(ruta, contenido, 'utf-8');
}

function xmlEscape(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function actualizarSitemap(productos) {
  const hoy = new Date().toISOString().slice(0, 10);
  const rutasEstaticas = [
    ['/', 'weekly', '1.0'],
    ['/tienda', 'weekly', '0.9'],
    ['/suscripciones', 'monthly', '0.8'],
    ['/blog', 'weekly', '0.7'],
    ['/blog-alimentacion', 'monthly', '0.7'],
    ['/blog-flores-de-bach', 'monthly', '0.7'],
    ['/blog-juguetes', 'monthly', '0.7'],
    ['/nosotros', 'monthly', '0.6'],
    ['/contacto', 'monthly', '0.6'],
    ['/envios', 'monthly', '0.5'],
    ['/devoluciones', 'monthly', '0.5'],
    ['/faq', 'monthly', '0.5'],
    ['/cuenta', 'monthly', '0.4'],
    ['/favoritos', 'monthly', '0.4']
  ];

  const urls = rutasEstaticas.map(([ruta, frecuencia, prioridad]) => `
  <url>
    <loc>${SITE_URL}${ruta}</loc>
    <lastmod>${hoy}</lastmod>
    <changefreq>${frecuencia}</changefreq>
    <priority>${prioridad}</priority>
  </url>`);

  for (const p of productos) {
    urls.push(`
  <url>
    <loc>${xmlEscape(`${SITE_URL}/productos/${p.slug}`)}</loc>
    <lastmod>${hoy}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>`);
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.join('\n') +
    `\n</urlset>\n`;

  fs.writeFileSync(SITEMAP_PATH, xml, 'utf-8');
  console.log(`✓ Actualizado: sitemap.xml (${productos.length} productos)`);
}

function sincronizarCatalogo(productos) {
  const catalogo = construirCatalogoFrontend(productos);
  const slugs = construirMapaSlugs(productos);

  escribirJsGlobal(PRODUCTS_DATA_PATH, 'productos', catalogo);
  escribirJsGlobal(PRODUCT_SLUGS_PATH, 'PRODUCT_SLUGS', slugs);
  actualizarSitemap(productos);

  console.log('✓ Generado: products-data.js');
  console.log('✓ Generado: product-slugs.js');
  console.log('✓ Actualizado: sitemap.xml');
}


function validarCatalogoCompleto(productos) {
  const errores = [];
  const advertencias = [];
  const skus = new Map();
  const slugs = new Map();

  productos.forEach((p, index) => {
    const label = p.nombre || p.slug || p.sku || `Producto ${index + 1}`;
    validarProducto(p);

    if (!String(p.audience || '').trim()) {
      advertencias.push(`${label}: audience vacío (producto heredado).`);
    }

    if (skus.has(p.sku)) {
      errores.push(`SKU duplicado "${p.sku}": ${skus.get(p.sku)} / ${label}.`);
    } else {
      skus.set(p.sku, label);
    }

    if (slugs.has(p.slug)) {
      errores.push(`Slug duplicado "${p.slug}": ${slugs.get(p.slug)} / ${label}.`);
    } else {
      slugs.set(p.slug, label);
    }
  });

  if (errores.length) {
    throw new Error(`Catálogo inválido:\n- ${errores.join('\n- ')}`);
  }

  if (advertencias.length) {
    console.warn(`⚠ ${advertencias.length} producto(s) heredado(s) sin audience.`);
  }

  return { errores, advertencias };
}

function main() {
  const args = process.argv.slice(2);
  const soloSlug = args.find(a => a.startsWith('--slug='))?.split('=')[1];
  const soloTest = args.includes('--test');

  const plantilla = leer(TEMPLATE_PATH);
  const headerHtml = leer(HEADER_PATH).trim();
  const footerHtml = leer(FOOTER_PATH).trim();
  const productosTodos = JSON.parse(leer(DATA_PATH)).map(normalizarProducto);

  // Valida estructura, duplicados y consistencia antes de escribir archivos.
  validarCatalogoCompleto(productosTodos);

  const productosPublicos = agruparProductosPublicos(productosTodos);
  for (const p of productosPublicos) {
    if (!p.grupoVariante) continue;
    if (!p.nombre || !p.slug || p.variantes.length < 2 || new Set(p.variantes.map(v=>v.label)).size !== p.variantes.length) throw new Error('Variantes inválidas: '+p.sku);
  }
  validarCatalogoCompleto(productosPublicos);
  let productos = [...productosPublicos];

  if (soloSlug) productos = productos.filter(p => p.slug === soloSlug);
  if (soloTest) productos = productos.filter(p => p.test === true);

  if (!productos.length) {
    console.error('No hay productos que coincidan con el filtro. Nada generado.');
    process.exit(1);
  }

  if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  let generados = 0;
  for (const productoOriginal of productos) {
    const p = normalizarProducto(productoOriginal);
    const html = generarHtml(p, plantilla, headerHtml, footerHtml);
    const destino = path.join(OUTPUT_DIR, `${p.slug}.html`);
    fs.writeFileSync(destino, html, 'utf-8');
    console.log(`✓ Generado: productos/${p.slug}.html`);
    generados++;
  }

  // Borra exclusivamente las fichas antiguas por formato cuando la ficha agrupada ya existe.
  for (const fila of productosTodos) {
    if (!fila.grupoVariante || !/^[a-z0-9-]+$/.test(fila.slug) || !/^[a-z0-9-]+$/.test(fila.slugPublico) || fila.slug===fila.slugPublico) continue;
    if (fs.existsSync(path.join(OUTPUT_DIR, fila.slugPublico+'.html'))) {
      const antigua=path.join(OUTPUT_DIR, fila.slug+'.html');
      if(fs.existsSync(antigua)) fs.unlinkSync(antigua);
    }
  }

  // Siempre sincroniza el catálogo completo, incluso cuando se genera
  // una sola ficha con --slug. tienda.html consume estos dos archivos.
  sincronizarCatalogo(productosPublicos);

  console.log(`\nTotal generado: ${generados} de ${productosPublicos.length} fichas públicas`);
}

main();
