/** POST /api/transcricao-consulta-audio — áudio cru da consulta (transcreve e apaga). Ver transcricao-consulta.js. */
import { audioHandler } from "./transcricao-consulta.js";

export default function handler(req, res) {
  return audioHandler(req, res);
}
