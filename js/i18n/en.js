/** English: built from textos.js (key = the Portuguese text). */
import textos from "./textos.js";

export default Object.fromEntries(textos.map(([pt, , en]) => [pt, en]));
