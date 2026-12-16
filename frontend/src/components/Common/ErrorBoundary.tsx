import React from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { Container, Alert } from '@govtechsg/sgds-react';
import { AlertTriangle } from 'lucide-react';
import i18n from '../../i18n';
import { reportClientError } from '../../services/errorReporting';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
    };
  }

  static getDerivedStateFromError(_error: Error): Partial<ErrorBoundaryState> {
    // Update state so the next render will show the fallback UI
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // Log error details to console
    console.error('ErrorBoundary caught an error:', error, errorInfo);

    // Kept in the server's error log, for the administrator.
    reportClientError(error, errorInfo.componentStack);

    this.setState({
      error,
      errorInfo,
    });
  }

  handleReset = () => {
    // Reset error state
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
    });

    // Reload the page to start fresh
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      // Custom fallback UI
      return (
        <Container className="py-5">
          <Alert show variant="danger" className="mb-4">
            <div className="d-flex align-items-start">
              <AlertTriangle className="me-3 flex-shrink-0" size={24} />
              <div className="flex-grow-1">
                <h4 className="alert-heading mb-3">{i18n.t('errorBoundary.title')}</h4>
                <p className="mb-3">{i18n.t('errorBoundary.description')}</p>

                {import.meta.env.DEV && this.state.error && (
                  <details className="mb-3">
                    <summary className="mb-2" style={{ cursor: 'pointer' }}>
                      <strong>{i18n.t('errorBoundary.detailsSummary')}</strong>
                    </summary>
                    <pre className="bg-light p-3 rounded" style={{ fontSize: '0.875rem' }}>
                      <code>{this.state.error.toString()}</code>
                    </pre>
                    {this.state.errorInfo && (
                      <pre
                        className="bg-light p-3 rounded mt-2"
                        style={{ fontSize: '0.875rem', maxHeight: '300px', overflow: 'auto' }}
                      >
                        <code>{this.state.errorInfo.componentStack}</code>
                      </pre>
                    )}
                  </details>
                )}

                <div className="d-flex gap-2">
                  <button className="btn btn-primary" onClick={this.handleReset}>
                    {i18n.t('errorBoundary.reload')}
                  </button>
                  <button
                    className="btn btn-outline-secondary"
                    onClick={() => (window.location.href = '/')}
                  >
                    {i18n.t('errorBoundary.goHome')}
                  </button>
                </div>
              </div>
            </div>
          </Alert>
        </Container>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
