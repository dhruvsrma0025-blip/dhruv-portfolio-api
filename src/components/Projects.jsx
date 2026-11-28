import { CodeXml, ExternalLink, Image as ImageIcon } from "lucide-react";
import { usePortfolio } from "../context/PortfolioContext";
import { mediaUrl } from "../lib/api";
import Reveal from "./Reveal";

function ProjectLinks({ project }) {
  return (
    <div className="pf-project-links">
      {project.liveUrl ? (
        <a
          className="pf-project-link"
          href={project.liveUrl}
          target="_blank"
          rel="noreferrer"
        >
          <ExternalLink aria-hidden="true" size={14} />
          Live demo
        </a>
      ) : null}
      {project.githubUrl ? (
        <a
          className="pf-project-link"
          href={project.githubUrl}
          target="_blank"
          rel="noreferrer"
        >
          <CodeXml aria-hidden="true" size={14} />
          GitHub
        </a>
      ) : null}
      {!project.liveUrl && !project.githubUrl ? (
        <span className="pf-project-link is-muted">Preview only</span>
      ) : null}
    </div>
  );
}

export default function Projects() {
  const { projects, settings } = usePortfolio();

  const galleryImages = Array.from(
    new Set([
      ...projects.map((project) => project.image).filter(Boolean),
      "/img/project-3.png",
      "/img/skills-photo.png",
      "/img/camera-mockup.png",
    ]),
  ).slice(0, 8);

  return (
    <section id="projects" className="relative px-6 py-20 sm:py-28">
      <Reveal
        as="h2"
        className="mb-14 text-center font-marker text-6xl text-(--color-ink) sm:text-7xl"
      >
        ai projects
      </Reveal>

      <Reveal className="mx-auto mb-16 flex max-w-4xl flex-col items-center gap-8 sm:flex-row sm:items-center sm:gap-12">
        <img
          alt="Camera mockup"
          className="w-64 shrink-0 rounded-sm sm:w-72"
          src="/img/camera-mockup.png"
        />
        <blockquote className="text-center sm:text-left">
          <p className="font-display text-xl leading-snug tracking-tight text-(--color-ink) sm:text-2xl">
            "{settings.projectQuoteText}"
          </p>
          <cite className="mt-4 block font-marker text-xl text-(--color-accent)">
            — {settings.projectQuoteAuthor}
          </cite>
        </blockquote>
      </Reveal>

      {projects.length ? (
        <div className="pf-projects-grid">
          {projects.map((project, index) => (
            <Reveal
              as="article"
              key={project.id || project.title}
              className="film-strip pf-project-card"
              delay={index * 120}
            >
              <div className="pf-project-thumb">
                {project.image ? (
                  project.liveUrl ? (
                    <a
                      href={project.liveUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open ${project.title}`}
                    >
                      <img
                        alt={project.title}
                        className="h-full w-full object-cover transition-transform duration-500 hover:scale-105"
                        src={mediaUrl(project.image)}
                      />
                    </a>
                  ) : (
                    <img
                      alt={project.title}
                      className="h-full w-full object-cover"
                      src={mediaUrl(project.image)}
                    />
                  )
                ) : (
                  <div className="pf-project-placeholder">
                    <ImageIcon aria-hidden="true" size={32} />
                    <span>No thumbnail yet</span>
                  </div>
                )}
                {project.featured ? (
                  <span className="pf-project-featured">Featured</span>
                ) : null}
              </div>

              <div className="pf-project-body">
                <div className="pf-project-heading">
                  <h3 className="font-display text-lg text-(--color-canvas)">
                    {project.title}
                  </h3>
                  {project.tag ? (
                    <span className="font-marker text-lg text-(--color-canvas)">
                      {project.tag}
                    </span>
                  ) : null}
                </div>

                {project.description ? (
                  <p className="pf-project-desc">{project.description}</p>
                ) : null}

                {project.technologies?.length ? (
                  <div className="pf-project-tech">
                    {project.technologies.map((tech) => (
                      <span key={tech}>{tech}</span>
                    ))}
                  </div>
                ) : null}

                <ProjectLinks project={project} />
              </div>
            </Reveal>
          ))}
        </div>
      ) : (
        <Reveal className="paper-note relative mx-auto max-w-md rounded-sm p-8 text-center">
          <p className="font-marker text-2xl text-(--color-accent)">
            projects coming soon
          </p>
          <p className="mt-2 font-body text-sm text-(--color-ink)/70">
            Add your first project from the admin panel to show it here.
          </p>
        </Reveal>
      )}

      {galleryImages.length ? (
        <div className="mx-auto mt-10 flex max-w-4xl gap-3 overflow-x-auto pb-2 [scrollbar-width:thin] sm:justify-center">
          {galleryImages.map((src, index) => (
            <div
              key={`${src}-${index}`}
              className="aspect-square w-16 shrink-0 overflow-hidden rounded-sm border border-(--color-ink)/15 sm:w-20"
            >
              <img
                alt=""
                aria-hidden="true"
                className="h-full w-full object-cover"
                src={src}
              />
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
