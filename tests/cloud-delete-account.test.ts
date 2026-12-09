import { describe, it, expect, vi } from 'vitest';
import { Cloud } from '../shared/cloud';

function setup() {
  const list = vi.fn();
  const remove = vi.fn().mockResolvedValue({ error: null });
  const rpc = vi.fn().mockResolvedValue({ error: null });
  const signOut = vi.fn().mockResolvedValue({ error: null });

  const cloud = new Cloud({
    storage: {
      from: vi.fn().mockReturnValue({ list, remove })
    },
    rpc,
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: { session: { user: { id: 'student-test' } } }
      }),
      signOut
    }
  } as any);

  return { cloud, list, remove, rpc, signOut };
}

describe('Cloud account deletion', () => {
  it('removes nested files before deleting the account', async () => {
    const { cloud, list, remove, rpc, signOut } = setup();

    list.mockImplementation(async (folder: string) => ({
      error: null,
      data: folder === 'student-test'
        ? [{ name: 'resources', id: null }]
        : [{ name: 'report.pdf', id: 'file-1' }]
    }));

    await cloud.deleteAccount();

    expect(remove).toHaveBeenCalledWith([
      'student-test/resources/report.pdf'
    ]);
    expect(rpc).toHaveBeenCalledWith('delete_my_account');
    expect(remove.mock.invocationCallOrder[0])
      .toBeLessThan(rpc.mock.invocationCallOrder[0]);
    expect(signOut).toHaveBeenCalled();
  });

  it('handles more than 100 attachments', async () => {
    const { cloud, list, remove } = setup();

    list.mockImplementation(async (_folder, options) => ({
      error: null,
      data: Array.from(
        { length: options.offset === 0 ? 100 : 25 },
        (_, i) => ({
          name: `file-${options.offset + i}.pdf`,
          id: `id-${options.offset + i}`
        })
      )
    }));

    await cloud.deleteAccount();

    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove.mock.calls[0][0]).toHaveLength(100);
    expect(remove.mock.calls[1][0]).toHaveLength(25);
  });

  it('refuses account deletion when listing fails', async () => {
    const { cloud, list, rpc } = setup();

    list.mockResolvedValue({
      data: null,
      error: { message: 'Test failure' }
    });

    await expect(cloud.deleteAccount()).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses account deletion when file removal fails', async () => {
    const { cloud, list, remove, rpc } = setup();

    list.mockResolvedValue({
      data: [{ name: 'report.pdf', id: 'file-1' }],
      error: null
    });

    remove.mockResolvedValue({
      error: { message: 'Test failure' }
    });

    await expect(cloud.deleteAccount()).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });
});
