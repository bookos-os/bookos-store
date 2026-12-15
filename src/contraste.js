const lienzo = document.createElement('canvas');
lienzo.width = lienzo.height = 1;
const pixel = lienzo.getContext('2d', { willReadFrequently: true });

function componer(colores) {
  pixel.clearRect(0, 0, 1, 1);
  for (const color of colores) {
    pixel.fillStyle = color;
    pixel.fillRect(0, 0, 1, 1);
  }
  return Array.from(pixel.getImageData(0, 0, 1, 1).data).slice(0, 3);
}

function luminancia(rgb) {
  const [rojo, verde, azul] = rgb.map(canal => {
    const valor = canal / 255;
    return valor <= 0.04045 ? valor / 12.92 : ((valor + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rojo + 0.7152 * verde + 0.0722 * azul;
}

function contraste(a, b) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function resolverContraste() {
  const raiz = document.documentElement;
  const estilos = getComputedStyle(raiz);
  const color = nombre => estilos.getPropertyValue(nombre).trim();
  const fondo = color('--bg');
  const tarjeta = color('--card');
  const secundario = componer([color('--tx2')]);
  const tinta = color('--tx');
  const superficies = [[fondo], [tarjeta]];
  for (const fondoBase of [fondo, tarjeta]) {
    for (const estado of ['--sbg', '--hov', '--act']) superficies.push([fondoBase, color(estado)]);
  }

  // El generador de la paleta aún puede publicar tintas insuficientes.
  // Se conservan sus colores cuando pasan sobre las superficies que usa la Store.
  const fondos = superficies.map(base => luminancia(componer(base)));
  const tintaRgb = componer([tinta]);
  for (let paso = 0; paso <= 10; paso++) {
    const canales = secundario.map((canal, i) => Math.round(canal + (tintaRgb[i] - canal) * paso / 10));
    if (paso < 10 && fondos.some(luz => contraste(luz, luminancia(canales)) < 4.5)) continue;
    raiz.style.setProperty('--tinta-secundaria', `rgb(${canales.join(',')})`);
    break;
  }
  for (const [superficie, preferida, destino] of [
    ['--blue', color('--on-accent'), '--tinta-acento'],
    ['--accent-container', color('--on-accent-container'), '--tinta-destacado'],
    ['--red', tinta, '--tinta-error'],
  ]) {
    const base = [fondo, color(superficie)];
    const luz = luminancia(componer(base));
    const elegida = contraste(luz, luminancia(componer([...base, preferida]))) >= 4.5
      ? preferida
      : contraste(luz, 0) >= 4.5 ? 'black' : 'white';
    raiz.style.setProperty(destino, elegida);
  }
}
