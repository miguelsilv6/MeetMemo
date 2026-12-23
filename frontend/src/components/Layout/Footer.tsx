import { Container, Row, Col } from '@govtechsg/sgds-react';
import { useTranslation } from 'react-i18next';
import SystemInfoBar from './SystemInfoBar';

export default function Footer({ isAdmin = false }: { isAdmin?: boolean }) {
  const { t } = useTranslation();

  return (
    <footer className="app-footer mt-auto py-4 bg-light">
      <Container>
        <Row>
          <Col className="text-center text-muted">
            <div>
              <small>{t('app.footer')}</small>
            </div>
            {isAdmin && <SystemInfoBar />}
          </Col>
        </Row>
      </Container>
    </footer>
  );
}
