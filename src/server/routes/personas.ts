import type { Hono } from 'hono';
import type { z } from 'zod';
import {
  PlayerPersonaInputSchema,
  PlayerPersonaPatchSchema,
} from '../../shared/worldpack-schemas.js';
import { PersonaValidationError, type PersonaStore } from '../personas.js';

function formatZodIssues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

export interface PersonaRouteDeps {
  app: Hono;
  personaStore: PersonaStore;
}

export function registerPersonaRoutes(deps: PersonaRouteDeps): void {
  const { app, personaStore } = deps;

  app.get('/api/personas', (c) => {
    return c.json({ personas: personaStore.list() });
  });

  app.post('/api/personas', async (c) => {
    const parsed = PlayerPersonaInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '面具参数不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    try {
      const persona = personaStore.create(parsed.data);
      return c.json({ persona }, 201);
    } catch (err) {
      if (err instanceof PersonaValidationError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  app.put('/api/personas/:id', async (c) => {
    const parsed = PlayerPersonaPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: '面具参数不正确', issues: formatZodIssues(parsed.error) }, 400);
    }
    try {
      const persona = personaStore.update(c.req.param('id'), parsed.data);
      if (!persona) return c.json({ error: '面具不存在' }, 404);
      return c.json({ persona });
    } catch (err) {
      if (err instanceof PersonaValidationError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  app.delete('/api/personas/:id', (c) => {
    const deleted = personaStore.delete(c.req.param('id'));
    if (!deleted) return c.json({ error: '面具不存在' }, 404);
    return c.json({ ok: true });
  });
}
