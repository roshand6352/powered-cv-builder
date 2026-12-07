@extends('web.layouts.marketing')

@section('content')
    @include('web.landing.partials.page-hero', [
        'title' => 'Pricing',
        'description' => 'Choose the plan that fits your job search. Pay securely with PayFast.',
    ])

    @include('web.landing.partials.pricing-plans', [
        'plans' => $plans,
        'currentPlan' => $currentPlan ?? null,
        'showAllPlansButton' => false,
        'showCurrentPlanBadge' => true,
    ])

    @include('web.landing.partials.faq')
    @include('web.landing.partials.cta')
@endsection
