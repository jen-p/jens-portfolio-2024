import React from 'react'
import PropTypes from 'prop-types'
import Link from 'next/link'
import ThemeToggle from './themeToggle'
//import Logo from '../assets/images/logo.inline.svg'

const Header = () => {
    const navItems = [
      { link: '/', title: 'Work' },
      { link: '/experiments/', title: 'Experiments' },
      { link: '/whoami/', title: 'Who Am I?' }
    ]

    return (
      <header>
        <div className="header-wrapper container">
          <div className="name">
              Jennifer Patel
          </div>
          <div className="header-nav">
            {navItems.map(navItem => {
              return (
                <Link
                  key={navItem.link}
                  href={navItem.link}
                  className={`header-nav__link ${navItem.class}`}
                >
                  {navItem.title}
                </Link>
              )
            })}
            <ThemeToggle />
          </div>

        </div>
      </header>
    )
}

export default Header
