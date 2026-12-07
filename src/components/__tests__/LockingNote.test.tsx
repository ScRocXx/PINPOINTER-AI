import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { LockingNote } from '../LockingNote';
import { LanguageProvider, en, hi } from '../../i18n';

const renderNote = async (lang: 'en' | 'hi') =>
  render(
    <LanguageProvider initialLanguage={lang}>
      <LockingNote />
    </LanguageProvider>,
  );

describe('LockingNote', () => {
  it('says in plain words what the one-time wait is for', async () => {
    await renderNote('en');
    expect(screen.getByTestId('database-locking')).toBeTruthy();
    expect(screen.getByRole('header')).toHaveTextContent(en['progress.lockingTitle']);
    expect(screen.getByText(en['progress.lockingBody'])).toBeTruthy();
    expect(en['progress.lockingBody']).toMatch(/once/);
  });

  it('in Hindi too', async () => {
    await renderNote('hi');
    expect(screen.getByText(hi['progress.lockingTitle'])).toBeTruthy();
    expect(screen.getByText(hi['progress.lockingBody'])).toBeTruthy();
  });
});
