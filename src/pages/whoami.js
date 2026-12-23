import React from 'react'
import Link from 'next/link'
import Image from 'next/image'

import styles from "../styles/main.scss"
import Layout from '../components/layout'

const skillGroups = [
  { title: 'Research & strategy', skills: ['Usability research', 'Product research', 'Product architecture', 'Journey mapping'] },
  { title: 'Design', skills: ['AI product design', 'Product design', 'Interface design', 'Prototyping', 'Figma', 'Adobe Design Suite'] },
  { title: 'Code', skills: ['HTML5', 'CSS, LESS, SCSS', 'Some JS, jQuery, React.js'] },
  { title: 'Leadership', skills: ['Project management', 'Studio management'] },
]

const publications = [
  {
    title: 'Physician Burnout',
    link: 'https://goinvo.com/vision/physician-burnout/',
    date: 'May 2020',
    role: 'Co-author',
    authors: ['Meghana Karande', 'Jen Patel'],
  },
  {
    title: 'A Guide to Patient-Centered Consent',
    link: 'https://goinvo.com/vision/patient-centered-consent/',
    date: 'Feb 2020',
    role: 'Co-author',
    authors: ['Sharon Lee', 'Jen Patel'],
  },
  {
    title: 'It’s Time for Open Source Healthcare',
    link: 'https://designmuseumfoundation.org/open-source-healthcare/',
    date: 'Summer 2019',
    role: 'Co-author',
    authors: ['Juhan Sonin', 'Jon Follett', 'Jen Patel'],
  },
  {
    title: 'Loneliness in Our Human Code',
    link: 'https://goinvo.com/vision/loneliness-in-our-human-code/',
    date: 'Nov 2018',
    role: 'Editor',
    authors: ['Vanessa Li', 'Jen Patel'],
  },
  {
    title: 'Inspired EHRs: Designing for Clinicians',
    link: 'http://inspiredehrs.org/',
    date: 'Fall 2015',
    role: 'Co-author, designer, engineer',
    extra: { label: 'JAMIA paper', link: 'https://academic.oup.com/jamia/article/26/2/95/5260829' },
    authors: ['Jeffery L Belden', 'Richelle J Koopman', 'Catherine Plaisant', 'Joi L Moore', 'Jennifer Patel', 'Nathan J Lowrance', 'Andrew Hutson', 'Suzanne A Boren'],
  },
]

const education = [
  { title: 'AI Product Design Certification', issuer: 'ELVTR', date: '2025' },
  { title: 'BFA, New Media Design & Imaging', issuer: 'Rochester Institute of Technology', date: '2007 – 2011' },
]

const Whoami = () => (
  <Layout>
    <div className="whoami container">
      <div className="content">
        <h1>Who am I?</h1>
        <div className="blurb section">
          <p>I'm Jennifer Patel, a Boston-based product designer with 15 years of experience leading UX and transforming complex challenges into intuitive solutions across healthcare, AI, government, and enterprise sectors, creating usable and beautiful designs for humans. I have a passion for creating solutions to advance medical science, improve access to care, and to keep pushing for social equality and global good.</p>
          <p>I'm currently a UX design lead at athenahealth, working on tools that help healthcare organizations exchange information more effectively. I lead design from end to end, conducting research and testing to inform design decisions, mapping workflows, and delivering designs to production.</p>
          <p>Before that, I was at GoInvo, designing for healthcare, government, and enterprise clients. I've covered projects in all aspects, from user and domain research, project management, ideation, pixels, prototypes, user testing, facilitating workshops, and guiding as well as contributing to development and production, ranging from small homegrown efforts to larger systems in corporate healthcare.</p>
          <p></p>
          <p>Outside the office, you’ll usually find me curled up with a good mystery, fantasy, or sci fi novel, working up a crochet project, or chasing my cats off my keyboard. I love experiencing stories- whether it’s through reading gaming, writing my own stories, or rewatching Star Trek and Doctor Who. </p>
        </div>

        <div className="flex-container">
          <div className="ethos section one-col">
            <h2>Ethos</h2>
            <ul>
              <li>Listen well</li>
              <li>Design with the human in the loop</li>
              <li>Make good work, but also Do Good</li>
            </ul>
          </div>

          <div className="skills section one-col">
            <h2>Skills</h2>
            <div className="skill-groups">
              {skillGroups.map((group) => (
                <div className="skill-group" key={group.title}>
                  <h3>{group.title}</h3>
                  <ul>
                    {group.skills.map((skill) => <li key={skill}>{skill}</li>)}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="pub section">
          <h2>Publications</h2>
          <div className="card-grid">
            {publications.map((pub) => (
              <div className="card" key={pub.title}>
                <h3><a href={pub.link}>{pub.title}</a></h3>
                <p className="card__meta">{pub.date} · {pub.role}</p>
                {pub.extra && <p className="card__extra"><a href={pub.extra.link}>{pub.extra.label}</a></p>}
                <p className="card__body">{pub.authors.join(', ')}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="edu section">
          <h2>Education</h2>
          <p>I'm always learning new things every day, and with every project.</p>
          <div className="card-grid">
            {education.map((item) => (
              <div className="card" key={item.title}>
                <h3>{item.title}</h3>
                <p className="card__body">{item.issuer}</p>
                <p className="card__meta">{item.date}</p>
              </div>
            ))}
          </div>
          
        </div>

      </div>
    </div>
  </Layout>
)

export default Whoami
