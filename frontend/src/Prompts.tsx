import { useState } from 'react'
import { ArrowUpRight, ChartNoAxesColumn, CodeXml, GraduationCap, Lightbulb, PenLine } from 'lucide-react'
import { Dialog } from './ui'

const groups = [
  { name: 'Write', icon: PenLine, color: '#3378f7', items: [
    'Draft a friendly email asking for feedback on my project.',
    'Turn my notes into a concise, polished summary.',
    'Help me write a short introduction for my portfolio.'
  ] },
  { name: 'Brainstorm', icon: Lightbulb, color: '#e29408', items: [
    'Suggest five creative side projects I could build this weekend.',
    'Brainstorm names for a neighborhood coffee shop.',
    'Help me plan a team activity for a remote group.'
  ] },
  { name: 'Code', icon: CodeXml, color: '#109875', items: [
    'Show me how to build an accessible dropdown in React.',
    'Walk me through debugging an API that sometimes times out.',
    'Write a Python script to organize my photos by date.'
  ] },
  { name: 'Analyze', icon: ChartNoAxesColumn, color: '#8855dd', items: [
    'Compare the pros and cons of working remotely and in an office.',
    'Identify the main trends and outliers in my data.',
    'Build a decision matrix for choosing between two job offers.'
  ] },
  { name: 'Learn', icon: GraduationCap, color: '#e56543', items: [
    'Explain quantum computing using an everyday analogy.',
    'Create a two-week study plan for learning conversational Spanish.',
    'Quiz me on world geography one question at a time.'
  ] },
]

export function Suggestions({ choose }: { choose: (i: number) => void }) {
  return <div className="suggestions">
    {groups.map(({ name, icon: Icon, color }, i) =>
      <button key={name} onClick={() => choose(i)}><Icon color={color} size={17} />{name}</button>)}
  </div>
}

export function Prompts({ initial, use, close }: { initial: number; use: (prompt: string) => void; close: () => void }) {
  const [index, select] = useState(initial)
  return <Dialog title="Prompt library" className="library" close={close}>
    <div className="categories">
      {groups.map((g, i) => <button key={g.name} aria-pressed={i === index} onClick={() => select(i)}>{g.name}</button>)}
    </div>
    {groups[index].items.map(prompt =>
      <button key={prompt} className="sample" onClick={() => use(prompt)}>{prompt}<ArrowUpRight size={17}/></button>)}
  </Dialog>
}
