import type { RequestHandler } from '@sveltejs/kit';
import userscript from '../../../../ext/build/userscript/nogon.user.js?raw';

export const prerender = true;

export const GET: RequestHandler = () =>
  new Response(userscript, { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } });
