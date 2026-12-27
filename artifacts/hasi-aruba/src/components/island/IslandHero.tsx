import { useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useListCategories } from '@workspace/api-client-react';
import { ArrowRight, Check, Droplet, Search, Snowflake, Zap } from 'lucide-react';
import { CARD } from '@/components/customer/coast';
import { Coast } from './Coast';
import type { HomeCopy } from './home-copy';

const pins = [
  { place: 'Noord', Icon: Snowflake, guide: 'M310 202C464 351 484 151 648 178' },
  { place: 'Santa Cruz', Icon: Droplet, guide: 'M694 500 Q804 433 764 289' },
  { place: 'San Nicolas', Icon: Zap, guide: 'M1015 780 Q1272 532 1088 290' },
];

export function IslandHero({ copy }: { copy: HomeCopy }) {
  const [, navigate] = useLocation();
  // Same cached list as the services grid: a chip never points at a service the API has retired.
  const { data: categories } = useListCategories();
  const chips = copy.chips.filter(([id]) => !categories || categories.some((c) => c.id === id));
  const [selected, select] = useState(0);
  const [stage, setStage] = useState(1);
  const start = useRef<{ x: number; y: number } | null>(null);
  const last = stage === copy.stages.length - 1;
  function choose(index: number) {
    select(index);
    setStage(0);
  }
  function cycle(delta: number) {
    choose((selected + delta + pins.length) % pins.length);
  }
  return (
    <section className="hero" id="start">
      <div className="hero-in">
        <div className="intro">
          <p className="intro-label">{copy.label}</p>
          <h1>
            {copy.heading}
            <br />
            <span>
              {copy.island}
              <svg aria-hidden="true" viewBox="0 0 310 24" preserveAspectRatio="none">
                <path d="M3 17Q134 -12 301 11Q313 15 297 16Q148 4 10 23Q-4 24 3 17Z" fill="#37d0c1" />
              </svg>
            </span>
          </h1>
          <p className="lede">{copy.intro}</p>
          <form
            className="ask"
            onSubmit={(event) => {
              event.preventDefault();
              const description = String(new FormData(event.currentTarget).get('job') ?? '').trim();
              navigate('/request', { state: { homeDescription: description } });
            }}
          >
            <label>
              <Search aria-hidden="true" />
              <input
                autoComplete="off"
                name="job"
                aria-label={copy.question}
                placeholder={copy.jobs[selected][1]}
                maxLength={250}
              />
            </label>
            <button className="btn btn-yellow" type="submit">
              {copy.prices}
              <ArrowRight aria-hidden="true" />
            </button>
          </form>
          {chips.length > 0 && (
            <nav className="chips" aria-label={copy.popular}>
              {chips.map(([id, name]) => (
                <Link key={id} href={'/request?category=' + id}>
                  {name}
                </Link>
              ))}
            </nav>
          )}
          <div className="benefits">
            <span>
              <Check />
              {copy.noAccount}
            </span>
            <span>
              <Check />
              {copy.updates}
            </span>
          </div>
        </div>
        <div className="examples" role="group" aria-label={copy.examples}>
          <div className="map">
            <picture>
              <source media="(max-width:700px)" srcSet="/island/aruba-small.webp" />
              <img
                className="reef"
                alt=""
                src="/island/aruba.webp"
                width="1550"
                height="1350"
                decoding="async"
                loading="lazy"
              />
            </picture>
            <Coast guide={pins[selected].guide} />
            {pins.map(({ place, Icon }, i) => (
              <button
                key={place}
                data-pin={i}
                aria-label={copy.jobs[i][0] + ', ' + place}
                aria-pressed={selected === i}
                onClick={() => choose(i)}
              >
                <Icon />
              </button>
            ))}
          </div>
          <div className="demo">
            <div className="example-label">{copy.examples}</div>
            <div
              className={'job ' + CARD}
              onTouchStart={(e) => {
                const touch = e.touches[0];
                start.current = { x: touch.clientX, y: touch.clientY };
              }}
              onTouchEnd={(e) => {
                if (!start.current) return;
                const touch = e.changedTouches[0];
                const dx = touch.clientX - start.current.x;
                if (Math.abs(dx) > 45 && Math.abs(touch.clientY - start.current.y) < 42)
                  cycle(dx < 0 ? 1 : -1);
                start.current = null;
              }}
            >
              <div aria-live="polite" aria-atomic="true">
                <strong>{copy.jobs[selected][0]}</strong>
                <div className="details">
                  <span>{pins[selected].place}</span>
                  <span id="status">{copy.stages[stage]}</span>
                </div>
              </div>
              <button
                id="next"
                aria-label={last ? copy.nextJob : copy.next}
                onClick={() => (last ? cycle(1) : setStage(stage + 1))}
              >
                <ArrowRight />
              </button>
              <div className="progress" aria-hidden="true">
                {copy.stageNames.map((label, i) => (
                  <span key={label} className={i < stage ? 'on' : i === stage ? 'on now' : ''}>
                    <i />
                    {label}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
      <svg className="wave" aria-hidden="true" viewBox="0 0 1440 64" preserveAspectRatio="none">
        <path d="M0 33Q302 -7 681 27T1440 11V64H0Z" fill="var(--sand)" />
      </svg>
    </section>
  );
}
