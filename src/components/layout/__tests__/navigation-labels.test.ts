import { describe, expect, it } from 'vitest';

import en from '../../../../messages/en.json';
import es from '../../../../messages/es.json';
import fr from '../../../../messages/fr.json';
import pt from '../../../../messages/pt.json';

// O2.8 F7/F8: the sidebar names the members area "Team" and keeps "Projects"
// for /dashboard/projects (owner request after the general pass), while the
// home shortcut describes it as "Documents".
// F16: the settings entry names its owner, matching the settings page title.
const EXPECTED = {
  es: {
    members: 'Equipo',
    projects: 'Proyectos',
    homeProjects: 'Documentos',
    membersTitle: 'Equipo de la organización',
    settings: 'Ajustes de organización',
  },
  en: {
    members: 'Team',
    projects: 'Projects',
    homeProjects: 'Documents',
    membersTitle: 'Organization team',
    settings: 'Organization settings',
  },
  pt: {
    members: 'Equipe',
    projects: 'Projetos',
    homeProjects: 'Documentos',
    membersTitle: 'Equipe da organização',
    settings: 'Configurações da organização',
  },
  fr: {
    members: 'Équipe',
    projects: 'Projets',
    homeProjects: 'Documents',
    membersTitle: "Équipe de l'organisation",
    settings: "Paramètres de l'organisation",
  },
} as const;

const MESSAGES = { es, en, pt, fr } as const;

describe('navigation labels', () => {
  it.each(Object.keys(EXPECTED) as (keyof typeof EXPECTED)[])(
    'should name the team and documents areas in %s',
    (locale) => {
      const messages = MESSAGES[locale];
      const expected = EXPECTED[locale];

      expect(messages.Navigation.nav_members).toBe(expected.members);
      expect(messages.Dashboard.quick_members).toBe(expected.members);
      expect(messages.Team.members_page_title).toBe(expected.membersTitle);
      expect(messages.Navigation.nav_projects).toBe(expected.projects);
      expect(messages.Dashboard.quick_projects).toBe(expected.homeProjects);
      expect(messages.Navigation.nav_settings).toBe(expected.settings);
      expect(messages.OrgSettings.page_title).toBe(expected.settings);
    },
  );
});
