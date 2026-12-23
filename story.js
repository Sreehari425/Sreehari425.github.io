// Each project's story draws itself the first time you see it: the branch grows down, and every
// commit pops up as the line gets to it.

(() => {
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const EVERY = 170; // from one commit to the next

    function tell(story) {
        story.classList.remove('untold');
        story.parentElement.querySelector('.cue').classList.add('done');
        if (calm.matches) return;
        const list = story.querySelector('ol');
        const items = [...list.children];
        list.animate({ '--told': [0, 1] }, { duration: EVERY * items.length, easing: 'linear' });
        items.forEach((li, i) => {
            const how = { delay: EVERY * i, fill: 'backwards' };
            li.animate({ opacity: [0, 1], translate: ['0 10px', '0 0'] }, { ...how, duration: 320, easing: 'ease-out' });
            li.animate({ scale: [0, 1.5, 1] }, { ...how, duration: 420, easing: 'cubic-bezier(.2, 1.25, .35, 1)', pseudoElement: '::before' });
        });
    }

    const seen = new IntersectionObserver((entries) => {
        for (const { isIntersecting, target } of entries) {
            if (!isIntersecting) continue;
            seen.unobserve(target);
            tell(target.closest('.story'));
        }
    });
    for (const story of document.querySelectorAll('.story')) {
        // The line stops at the last dot, however tall the last commit is
        const list = story.querySelector('ol');
        new ResizeObserver(() => list.style.setProperty('--end', `${list.lastElementChild.offsetTop + 12}px`)).observe(list);
        story.classList.add('untold');
        seen.observe(list.firstElementChild);
        story.parentElement.querySelector('.cue').addEventListener('click', () => {
            story.scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth', block: 'start' });
        });
    }
})();
