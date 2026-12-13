import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AdminAuditLog from './AdminAuditLog';

describe('AdminAuditLog', () => {
  it('names the template events and shows their details', () => {
    render(
      <AdminAuditLog
        loading={false}
        onRefresh={vi.fn()}
        entries={[
          {
            id: 1,
            changed_at: '2026-12-13T10:00:00Z',
            actor: 'admin',
            setting_key: 'docx_template_uploaded',
            old_value: null,
            new_value: { file_name: 'Relatório.docx', sha256: 'abc' },
          },
        ]}
      />
    );

    expect(screen.getByText('Template Word importado')).toBeInTheDocument();
    expect(screen.getByText('file_name: Relatório.docx · sha256: abc')).toBeInTheDocument();
  });
});
