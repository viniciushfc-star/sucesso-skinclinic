/** Español: sale de textos.js (clave = texto en portugués). */
import textos from "./textos.js";

export default Object.fromEntries(textos.map(([pt, es]) => [pt, es]));
