import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpcMock = vi.fn();

vi.mock('../src/net/supabase.ts', () => ({
  supabase: () => ({ rpc: rpcMock }),
  ensureSession: vi.fn(async () => undefined),
}));

vi.mock('../src/env.ts', () => ({
  hasSupabase: () => true,
}));

import { setExternalStatusById, setInternalStatusById } from '../src/net/admin.ts';

const ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  rpcMock.mockReset();
});

describe('تغيير حالة الطلب بالمعرّف (0030)', () => {
  it('الطلب الخارجي: يستدعي الدالة بالـ id ويتحقق من الرد', async () => {
    rpcMock.mockResolvedValueOnce({ data: { ok: true, id: ID, status: 'ready' }, error: null });
    await expect(setExternalStatusById(ID, '123', 'ready')).resolves.toBeUndefined();
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith('admin_set_external_status_by_id', { p_id: ID, p_status: 'ready' });
  });

  it('الطلب الداخلي: يستدعي الدالة بالـ id ويتحقق من الرد', async () => {
    rpcMock.mockResolvedValueOnce({ data: { ok: true, id: ID, status: 'cancelled' }, error: null });
    await expect(setInternalStatusById(ID, '7', 'cancelled')).resolves.toBeUndefined();
    expect(rpcMock).toHaveBeenCalledWith('admin_set_internal_status_by_id', { p_id: ID, p_status: 'cancelled' });
  });

  it('ردٌ بحالة مختلفة عن المطلوبة يرمي خطأ ولا يمر بصمت', async () => {
    rpcMock.mockResolvedValueOnce({ data: { ok: true, id: ID, status: 'preparing' }, error: null });
    await expect(setExternalStatusById(ID, '123', 'ready')).rejects.toThrow();
  });

  it('إن لم تُشغَّل هجرة 0030 بعد يعود للدالة القديمة بالرقم', async () => {
    rpcMock
      .mockResolvedValueOnce({ data: null, error: { message: 'Could not find the function public.admin_set_external_status_by_id in the schema cache' } })
      .mockResolvedValueOnce({ data: { ok: true }, error: null });
    await expect(setExternalStatusById(ID, '123', 'ready')).resolves.toBeUndefined();
    expect(rpcMock).toHaveBeenCalledTimes(2);
    expect(rpcMock).toHaveBeenLastCalledWith('admin_set_external_status', { p_number: '123', p_status: 'ready' });
  });

  it('غياب المعرّف يمر مباشرة للدالة القديمة بالرقم', async () => {
    rpcMock.mockResolvedValueOnce({ data: { ok: true }, error: null });
    await expect(setInternalStatusById('', '7', 'ready')).resolves.toBeUndefined();
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith('admin_upsert_order', { p_number: '7', p_status: 'ready' });
  });

  it('أخطاء حقيقية أخرى لا تُبتلع بالرجوع الصامت', async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    await expect(setExternalStatusById(ID, '123', 'ready')).rejects.toThrow('boom');
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });
});
