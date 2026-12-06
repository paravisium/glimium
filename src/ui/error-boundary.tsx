/**
 * Filet de sécurité : si une page plante, on affiche un message et un retour
 * au lieu d'un écran blanc dont on ne peut plus sortir.
 */
import { Component, type ReactNode } from 'react';
import { Icon } from '@/ui/icons';

export class ErrorBoundary extends Component<{ children: ReactNode; onBack: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[glimium] page en erreur', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="empty" role="alert">
        <Icon name="alert" className="h-10 w-10 text-brass" />
        <h2>Cette page n'a pas pu s'afficher</h2>
        <p>Le reste de Glimium fonctionne. Reviens en arrière et réessaie.</p>
        <button
          type="button"
          className="btn btn-light"
          onClick={() => {
            this.setState({ failed: false });
            this.props.onBack();
          }}
        >
          <Icon name="back" className="h-4 w-4" />
          Retour
        </button>
      </div>
    );
  }
}
