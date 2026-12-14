-- WatchMov — deduplicação de TVs conectadas pelo ID persistente do aparelho (13/12/2026). Idempotente.
-- Antes, `wm_tv_devices` chaveava só por `session_id`: reinstalar o app ou refazer login por QR criava
-- sessão nova em `auth.sessions` (que não expira sozinha) e duplicava a mesma TV na lista.

ALTER TABLE public.wm_tv_devices ADD COLUMN IF NOT EXISTS device_id text;
CREATE INDEX IF NOT EXISTS wm_tv_devices_user_device_idx
  ON public.wm_tv_devices (user_id, device_id) WHERE device_id IS NOT NULL;

-- Registra/atualiza a TV na conta. Com `dev_id` preenchido, remove registros e sessões antigas do MESMO
-- aparelho nesta conta (evita duplicata) e preserva o `custom_name` que a pessoa deu no celular.
-- Sem `dev_id` (APK antigo): faz o upsert por `session_id` como antes, sem mexer em outras linhas.
CREATE OR REPLACE FUNCTION public.wm_tv_device_register(
  uid uuid,
  sid uuid,
  dev_name text,
  dev_model text,
  dev_id text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  clean_id text := nullif(btrim(coalesce(dev_id, '')), '');
  old_sids uuid[];
  kept_name text;
BEGIN
  IF clean_id IS NOT NULL THEN
    SELECT array_agg(d.session_id),
           (SELECT d2.custom_name FROM public.wm_tv_devices d2
             WHERE d2.user_id = uid AND d2.device_id = clean_id AND d2.custom_name IS NOT NULL
             ORDER BY d2.last_seen_at DESC LIMIT 1)
      INTO old_sids, kept_name
      FROM public.wm_tv_devices d
     WHERE d.user_id = uid AND d.device_id = clean_id AND d.session_id <> sid;

    IF old_sids IS NOT NULL AND array_length(old_sids, 1) > 0 THEN
      DELETE FROM public.wm_tv_devices
       WHERE user_id = uid AND session_id = ANY(old_sids);
      DELETE FROM auth.sessions
       WHERE user_id = uid AND id = ANY(old_sids);
    END IF;
  END IF;

  INSERT INTO public.wm_tv_devices (session_id, user_id, name, model, device_id, custom_name, last_seen_at)
  VALUES (sid, uid, coalesce(nullif(btrim(dev_name), ''), 'TV'), dev_model, clean_id, kept_name, now())
  ON CONFLICT (session_id) DO UPDATE SET
    name         = EXCLUDED.name,
    model        = EXCLUDED.model,
    device_id    = coalesce(EXCLUDED.device_id, public.wm_tv_devices.device_id),
    custom_name  = coalesce(public.wm_tv_devices.custom_name, EXCLUDED.custom_name),
    last_seen_at = now();

  RETURN coalesce(array_length(old_sids, 1), 0);
END $$;

REVOKE ALL ON FUNCTION public.wm_tv_device_register(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wm_tv_device_register(uuid, uuid, text, text, text) TO service_role;
