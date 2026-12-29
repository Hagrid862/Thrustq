import { DocumentGlyph } from '../../../../components/document-glyph';
import { ProjectGlyph, projectIcons } from '../../../../components/project-icon';
import { Row, Specimen } from '../specimen';

const colors = ['red', 'blue', 'purple', 'orange', 'green', null] as const;

export default function ProjectIconsSection() {
  return (
    <Specimen title="Project icons">
      <Row label="project">
        {Object.entries(projectIcons).map(([key, { name }]) => (
          <span key={key} className="flex items-center gap-1.5">
            <ProjectGlyph project={{ icon: key, color: null }} />
            {name}
          </span>
        ))}
      </Row>
      <Row label="colors">
        {colors.map((color) => (
          <ProjectGlyph key={color ?? 'none'} project={{ icon: 'rocket', color }} />
        ))}
      </Row>
      <Row label="document">
        <DocumentGlyph document={{ icon: null, color: null }} />
        <DocumentGlyph document={{ icon: 'bulb', color: 'orange' }} />
        <DocumentGlyph document={{ icon: 'flag', color: 'green' }} />
      </Row>
    </Specimen>
  );
}
